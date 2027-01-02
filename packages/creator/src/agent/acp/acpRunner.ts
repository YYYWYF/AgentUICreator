import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { realpath } from "node:fs/promises";
import type { CreateElicitationResponse, PromptResponse } from "@agentclientprotocol/sdk";
import { readCreatorHostEnvironment, resolveCreatorAgentMode, resolveCreatorVerificationMode } from "../../creatorRuntimeConfig.js";
import { CREATOR_ACP_BARE_ENV } from "../../shared.js";
import { RunActivity } from "../activity.js";
import type { CreatorQuestionStep } from "../creatorInterruptTypes.js";
import { agentMessages } from "../messages.js";
import { requestOperator } from "../operator.js";
import { checkCreatorPostconditions, isNoChangeEvidenceCurrent } from "../outcome.js";
import { inspectRuntime } from "../runtime-evidence.js";
import { isRecord, type AgentInput, type CreatorRuntimeLike, type Publish } from "../runtimeContract.js";
import { createCreatorToolHandlers, TOOL_GROUPS, visibleTool, type ConfirmCreatorTool, type ToolContext } from "../tool-handlers.js";
import { AcpClient, acpError } from "./client.js";
import { acpHandshakeTimeout, readCreatorHarnessAgentConfig, resolveAcpCommand, type CreatorHarnessAgentConfig } from "./discovery.js";
import { translateElicitation, validateAnswers } from "./elicitation.js";
import { AcpEventMapper } from "./eventMapper.js";
import { startKernelSync, type KernelSyncHandle } from "./kernelUpdater.js";
import { exposedAcpToolNames, handleCreatorMcp, type AcpToolContext } from "./mcpServer.js";
import { AcpPermissionPolicy } from "./policy.js";
import { buildAcpPrompt } from "./promptBuilder.js";

const manifest: unknown = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
const version = isRecord(manifest) && typeof manifest.version === "string" ? manifest.version : "0.0.0";
const cancelForm = { action: "cancel" } as const;
const allGroups = new Set(Object.keys(TOOL_GROUPS));
const sensitiveTools = new Set(["takeover_plugin_source", "purge_ui_plugin", "prepare_ui_plugin_development"]);
const unsafeModes = new Set(["auto", "auto-edit", "yolo", "bypass", "bypasspermissions", "accept-edits", "acceptedits", "full-auto", "dontask"]);
const UPPERCASE_ERROR_CODE = /^[A-Z][A-Z0-9_]{2,}$/u;

export function normalizeAcpError(error: unknown): Error {
  const record = isRecord(error) ? error : undefined;
  const rawCode = record && "code" in record ? record.code : undefined;
  const rawMessage = error instanceof Error
    ? error.message
    : record && typeof record.message === "string"
      ? record.message
      : undefined;
  const rawData = record && "data" in record ? record.data : undefined;
  const data = isRecord(rawData) ? rawData : undefined;
  const dataString = typeof rawData === "string" && rawData.trim() ? rawData.trim() : undefined;
  const dataCode = data && typeof data.code === "string" && data.code.trim()
    ? data.code.trim()
    : dataString && UPPERCASE_ERROR_CODE.test(dataString)
      ? dataString
      : undefined;
  const dataMessage = data && typeof data.message === "string" && data.message.trim()
    ? data.message.trim()
    : dataString;

  if (error instanceof Error && error.name === "AbortError" && dataCode === undefined) {
    return error;
  }

  if (typeof rawCode === "string" && rawCode.trim()) {
    return error instanceof Error ? error : acpError(rawCode.trim(), rawMessage?.trim() || rawCode.trim());
  }

  const trimmedMessage = rawMessage?.trim();
  const messageCode = trimmedMessage && UPPERCASE_ERROR_CODE.test(trimmedMessage) ? trimmedMessage : undefined;

  if ((typeof rawCode === "number" && (rawCode < 0 || rawData !== undefined || messageCode !== undefined)) || dataCode !== undefined) {
    const resolvedCode = dataCode ?? messageCode ?? "CREATOR_ACP_RUN_FAILED";
    const resolvedMessage = dataMessage
      ?? (trimmedMessage && trimmedMessage !== "Internal error" ? trimmedMessage : resolvedCode);
    return acpError(resolvedCode, resolvedMessage);
  }

  if (error instanceof Error) {
    if (messageCode && messageCode !== "CREATOR_RUN_STOPPED") {
      return acpError(messageCode, trimmedMessage);
    }
    return error;
  }

  return acpError(messageCode ?? "CREATOR_ACP_RUN_FAILED", trimmedMessage || "CREATOR_ACP_RUN_FAILED");
}

function userMessage(input: AgentInput): string {
  const message = input.messages.filter(item => isRecord(item) && item.role === "user").at(-1);
  if (!isRecord(message)) return "";
  if (typeof message.content === "string") return message.content;
  return Array.isArray(message.content)
    ? message.content.flatMap((part: unknown) => isRecord(part) && typeof part.text === "string" ? [part.text] : []).join("\n")
    : "";
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error("Aborted"), { name: "AbortError" }));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? Object.assign(new Error("Aborted"), { name: "AbortError" }));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

type Answers = Record<string, string[]>;
interface Interrupt {
  id: string;
  steps: CreatorQuestionStep[];
  settle(answers: Answers | undefined): void;
}
interface Confirmation {
  toolName: string;
  steps: CreatorQuestionStep[];
  apply: Parameters<ConfirmCreatorTool>[2];
  planHash: string;
}
interface View {
  input: AgentInput;
  publish: Publish;
  end: ReturnType<typeof deferred<void>>;
  detach(): void;
}
interface Execution {
  readonly bare: boolean;
  readonly sessionKey: string;
  context: ToolContext;
  controller: AbortController;
  view: View | undefined;
  tail: Promise<void>;
  toolWork: Promise<void>;
  confirmation: Confirmation | undefined;
  preparingConfirmation: boolean;
  pausing: boolean;
  toolIntakeOpen: boolean;
  client?: AcpClient;
  sessionId?: string;
  modelCalls: number;
  toolCalls: number;
  textSent: boolean;
}

export class CreatorAcpRuntime implements CreatorRuntimeLike {
  readonly engine = "acp";
  readonly diagnostics = new Map<string, { threadId: string }>();
  readonly pending = new Map<string, Interrupt>();
  readonly mode: string;
  readonly verificationMode: "static_only" | "static_and_runtime";
  readonly behaviorVerificationEnabled: boolean;
  readonly bare: boolean;
  readonly #environment: NodeJS.ProcessEnv;
  readonly #harnessConfig: CreatorHarnessAgentConfig;
  readonly #sessions = new Map<string, { sessionId: string; additionalDirectoriesRoot?: string }>();
  readonly #executions = new Map<string, Execution>();
  readonly #toolContexts = new Map<string, AcpToolContext>();
  #client: AcpClient | undefined;
  #kernelVersion: string | undefined;
  #kernelSync: KernelSyncHandle | undefined;
  #initialSyncConsumed = false;
  #disposed = false;
  #mcp?: { url: string; token: string };

  constructor(readonly root: string, readonly skills: string, readonly contracts: string, configRoot?: string) {
    this.#environment = readCreatorHostEnvironment(configRoot);
    for (const [key, value] of Object.entries(process.env)) if (value?.trim()) this.#environment[key] = value;
    this.mode = resolveCreatorAgentMode({ environment: this.#environment });
    this.verificationMode = resolveCreatorVerificationMode({ environment: this.#environment });
    const behavior = this.#environment.CREATOR_BEHAVIOR_VERIFICATION_ENABLED ?? "0";
    if (!["0", "1"].includes(behavior)) throw acpError("CREATOR_BEHAVIOR_VERIFICATION_ENABLED_INVALID");
    this.behaviorVerificationEnabled = behavior === "1";
    const bare = this.#environment[CREATOR_ACP_BARE_ENV]?.trim() || "1";
    if (!["0", "1"].includes(bare)) throw acpError("CREATOR_ACP_BARE_INVALID");
    this.bare = bare === "1";
    acpHandshakeTimeout(this.#environment);
    this.#harnessConfig = readCreatorHarnessAgentConfig();
    if (this.mode !== "echo") {
      const probe = resolveAcpCommand(this.#environment, { versionRange: this.#harnessConfig.versionRange });
      this.#kernelVersion = probe.available ? probe.kernelVersion : undefined;
      this.#kernelSync = startKernelSync({
        environment: this.#environment,
        mode: this.mode,
        initialResolution: probe,
        config: this.#harnessConfig,
      });
    }
  }

  get kernelVersion(): string | undefined { return this.#kernelVersion; }

  configureMcp(url: string, token: string) { this.#mcp = { url, token }; }

  handleMcpRequest(req: IncomingMessage, res: ServerResponse) {
    return handleCreatorMcp(req, res, threadId => this.#toolContexts.get(threadId), version);
  }

  async run(input: AgentInput, signal: AbortSignal, publish: Publish, cancelMarker?: string) {
    const { threadId, runId } = input;
    await publish({ type: "RUN_STARTED", threadId, runId });
    if (this.mode === "echo") {
      const id = randomUUID();
      await publish({ type: "TEXT_MESSAGE_START", messageId: id, role: "assistant" });
      await publish({ type: "TEXT_MESSAGE_CONTENT", messageId: id, delta: userMessage(input) });
      await publish({ type: "TEXT_MESSAGE_END", messageId: id });
      await publish({ type: "RUN_FINISHED", threadId, runId, result: { runtime: "typescript", completion: "success" } });
      return;
    }
    const resume = input.forwardedProps?.command?.resume;
    const pending = this.pending.get(threadId);
    let execution = this.#executions.get(threadId);
    if (resume) {
      if (!execution || !pending || pending.id !== resume.interruptId || execution.view) throw acpError("CREATOR_INTERRUPT_NOT_FOUND");
      const answers = await validateAnswers(pending.steps, resume.answers);
      if (this.pending.get(threadId) !== pending) throw acpError("CREATOR_INTERRUPT_NOT_FOUND");
      signal.throwIfAborted();
      const view = this.#attach(execution, input, signal, publish, cancelMarker);
      await publish({ type: "CUSTOM", name: "on_interrupt_resumed", value: { interruptId: pending.id } });
      this.pending.delete(threadId);
      pending.settle(answers);
      return Promise.race([execution.tail, view.end.promise]);
    }
    if (execution) throw acpError(pending ? "CREATOR_INTERRUPT_PENDING" : "CREATOR_RUN_ACTIVE");
    if (this.#disposed) throw acpError("CREATOR_RUNTIME_DISPOSED");

    const controller = new AbortController();
    const activity = new RunActivity(this.root, runId, controller.signal);
    const context: ToolContext = {
      root: this.root, skills: this.skills, contracts: this.contracts, threadId, signal: controller.signal,
      activity, diagnostics: this.diagnostics, userMessage: userMessage(input), groups: new Set(), authorizedPlugins: new Set(),
      readOnly: this.mode === "domain-read", verificationMode: this.verificationMode,
      behaviorVerificationEnabled: this.behaviorVerificationEnabled, messages: agentMessages(this.#environment.CREATOR_LOCALE),
    };
    // ACP binds MCP servers at session creation. Never reuse a native session for a controlled request or vice versa.
    const bare = this.bare && input.forwardedProps?.creatorTools !== "yst-login";
    execution = { bare, sessionKey: JSON.stringify([threadId, bare]), controller, context, view: undefined, tail: Promise.resolve(), toolWork: Promise.resolve(),
      confirmation: undefined, preparingConfirmation: false, pausing: false, toolIntakeOpen: true, modelCalls: 0, toolCalls: 0, textSent: false };
    const current = execution;
    const view = this.#attach(current, input, signal, publish, cancelMarker);
    this.#executions.set(threadId, current);
    current.tail = this.#execute(current).catch(async error => {
      const receipt = await activity.persist();
      const changedPaths = [...new Set([...receipt.files.map(file => file.path), ...activity.recoveries.flatMap(item => item.changedPaths)])];
      const isStoppedAbort = controller.signal.aborted && error instanceof Error && (
        error.name === "AbortError" || error.message === "CREATOR_RUN_STOPPED" || !("code" in error)
      );
      const failure = isStoppedAbort ? error : normalizeAcpError(error);
      const failureCode = "code" in failure && typeof failure.code === "string" ? failure.code : undefined;
      throw Object.assign(failure, { creatorMetadata: { receipt, ...(activity.recoveries.length ? { recoveries: activity.recoveries } : {}),
        creatorRunOutcome: { status: controller.signal.aborted && failureCode === undefined ? "stopped" : "failed",
          ...(failureCode !== undefined ? { code: failureCode } : {}),
          changeStatus: activity.unrecoverablePaths.size || receipt.transaction.conflicts.length ? "unknown" : changedPaths.length ? "committed" : "none",
          changedPaths, toolErrors: context.toolObservations?.filter(item => item.status === "error").slice(-3) ?? [] },
      } });
    }).finally(() => {
      this.pending.get(threadId)?.settle(undefined);
      this.pending.delete(threadId);
      this.#toolContexts.delete(threadId);
      this.#executions.delete(threadId);
      current.view?.detach();
    });
    // Keep the background run observed while its HTTP view is suspended.
    void current.tail.catch(() => {});
    return Promise.race([current.tail, view.end.promise]);
  }

  #attach(execution: Execution, input: AgentInput, signal: AbortSignal, publish: Publish, marker?: string) {
    const abort = () => execution.controller.abort(signal.reason);
    const view: View = { input, publish, end: deferred<void>(), detach: () => signal.removeEventListener("abort", abort) };
    execution.view = view;
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    if (marker) execution.context.cancelMarker = marker;
    execution.context.requestRuntimeObservation = request => publish({
      type: "CUSTOM", name: "creator_runtime_observation_requested", value: { ...request, threadId: input.threadId },
    });
    return view;
  }

  async #connect(signal: AbortSignal) {
    if (this.#disposed) throw acpError("CREATOR_RUNTIME_DISPOSED");
    if (this.#client?.usable) return this.#client;
    await this.#client?.dispose();
    this.#sessions.clear();
    let resolution = resolveAcpCommand(this.#environment, { versionRange: this.#harnessConfig.versionRange });
    if (!resolution.available && resolution.code === "CREATOR_ACP_AGENT_NOT_FOUND") {
      if (this.#initialSyncConsumed) {
        this.#kernelSync?.dispose();
        this.#kernelSync = startKernelSync({
          environment: this.#environment,
          mode: this.mode,
          initialResolution: resolution,
          config: this.#harnessConfig,
        });
      }
      const pendingSync = this.#kernelSync?.initialReady;
      if (pendingSync) {
        this.#initialSyncConsumed = true;
        const outcome = await awaitWithAbort(pendingSync, signal);
        signal.throwIfAborted();
        if (this.#disposed) throw acpError("CREATOR_RUNTIME_DISPOSED");
        resolution = resolveAcpCommand(this.#environment, { versionRange: this.#harnessConfig.versionRange });
        if (!resolution.available && outcome.message) {
          throw acpError(resolution.code, `${outcome.message} (${resolution.reason})`);
        }
      }
    }
    if (!resolution.available) throw acpError(resolution.code, resolution.reason);
    if (resolution.kernelVersion) this.#kernelVersion = resolution.kernelVersion;
    const root = await realpath(this.root);
    signal.throwIfAborted();
    if (this.#disposed) throw acpError("CREATOR_RUNTIME_DISPOSED");
    const client = this.#client = new AcpClient(resolution.command, root, acpHandshakeTimeout(this.#environment));
    await this.#handshake(client, signal, () => client.initialize(version));
    return client;
  }

  async #handshake<T>(client: AcpClient, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    const abort = () => { void client.dispose().catch(() => {}); };
    signal.addEventListener("abort", abort, { once: true });
    try { signal.throwIfAborted(); const value = await task(); signal.throwIfAborted(); return value; }
    catch (error) { await client.dispose(); signal.throwIfAborted(); throw error; }
    finally { signal.removeEventListener("abort", abort); }
  }

  async #execute(execution: Execution) {
    const { context } = execution;
    const { threadId, signal, activity } = context;
    let exposedTools = new Set<string>();
    let scope: AcpToolContext | undefined;
    if (!execution.bare) {
      const handlers = await createCreatorToolHandlers(context, {
        exactDiskEdits: true,
        confirm: async (toolName, steps, apply, planHash) => {
          if (!planHash || execution.confirmation || this.pending.has(threadId)) throw acpError("CREATOR_INTERRUPT_PENDING");
          execution.confirmation = { toolName, steps, apply, planHash };
          return { status: "awaiting_user_confirmation", planHash, instruction: "End this prompt turn and wait for the Creator Host confirmation." };
        },
        planPurge: async input => {
          const plan = await requestOperator(context.root, "plan_purge_ui_plugin", input, signal);
          if (!isRecord(plan.input) || typeof plan.planHash !== "string") throw acpError("CREATOR_OPERATOR_RESULT_CONTRACT_INVALID");
          return { input: plan.input, planHash: plan.planHash, description: JSON.stringify(plan) };
        },
      });
      exposedTools = exposedAcpToolNames(handlers, context);
      const seen = new Map<string, number>();
      const activeScope: AcpToolContext = { context, handlers, invoke: async (name, args) => {
        if (!execution.toolIntakeOpen) throw acpError("CREATOR_MCP_CONTEXT_UNAVAILABLE");
        const writes = !visibleTool(name, { ...context, readOnly: true, groups: allGroups })
          && !(name === "connect_yst_login" && args.preview === true);
        if (!execution.view || execution.pausing || this.pending.has(threadId) || (writes && (execution.confirmation || execution.preparingConfirmation))) {
          if (writes && !execution.pausing && execution.sessionId) execution.client?.cancel(execution.sessionId);
          throw acpError("CREATOR_INTERRUPT_PENDING");
        }
        const proposes = sensitiveTools.has(name) || (name === "connect_yst_login" && args.preview === false);
        if (proposes) execution.preparingConfirmation = true;
        const task = execution.toolWork.then(async () => {
          signal.throwIfAborted();
          if (this.#toolContexts.get(threadId) !== activeScope) throw acpError("CREATOR_MCP_CONTEXT_UNAVAILABLE");
          const key = JSON.stringify([name, args, activity.revision, context.evidenceRevision ?? 0]);
          const count = (seen.get(key) ?? 0) + 1;
          seen.set(key, count);
          if (seen.size > 1000) seen.delete(seen.keys().next().value!);
          if (count >= 4) {
            const error = acpError("CREATOR_NO_PROGRESS");
            execution.controller.abort(error);
            throw error;
          }
          if (writes && name !== "validate_creator_changes") context.completionEvidenceRequired = true;
          return handlers.get(name)!.run(args, true);
        });
        execution.toolWork = task.then(() => undefined, () => undefined);
        if (!proposes) return task;
        // Planning scans the target. Return promptly even on slow disks and
        // finish plan preparation outside the MCP request before suspending.
        return this.#proposalResponse(execution, task);
      } };
      scope = activeScope;
      this.#toolContexts.set(threadId, scope);
    }
    const client = execution.client = await this.#connect(signal);
    const existing = this.#sessions.get(execution.sessionKey);
    let sessionId = existing?.sessionId;
    let additionalDirectoriesRoot = existing?.additionalDirectoriesRoot;
    if (!sessionId) {
      if (execution.bare) {
        const session = await this.#handshake(client, signal, () => client.newSession([]));
        sessionId = session.sessionId;
        await activity.log("acp_bare_session", { sessionId });
      } else {
        const mcp = this.#mcp && { ...this.#mcp, url: new URL(this.#mcp.url) };
        // Isolate session headers on clients that cache MCP connections by URL.
        mcp?.url.searchParams.set("scope", randomUUID());
        const skillsRoot = await realpath(this.skills);
        signal.throwIfAborted();
        const session = await this.#handshake(client, signal, () => client.newSession(mcp ? [{
          type: "http", name: "creator", url: mcp.url.href, headers: [
            { name: "Authorization", value: `Bearer ${mcp.token}` },
            { name: "X-Creator-Thread-Id", value: threadId },
          ],
        }] : [], [skillsRoot]));
        if (session.currentModeId && unsafeModes.has(session.currentModeId.toLowerCase())) {
          throw acpError("CREATOR_ACP_UNSAFE_MODE");
        }
        sessionId = session.sessionId;
        additionalDirectoriesRoot = session.additionalDirectoriesSupported ? skillsRoot : undefined;
        if (!session.defaultModeSupported) await activity.log("acp_mode_unavailable");
      }
    }
    let prompt = execution.bare
      ? context.userMessage
      : await buildAcpPrompt(context, !existing, {
        ystLogin: execution.view?.input.forwardedProps?.creatorTools === "yst-login",
        ...(additionalDirectoriesRoot ? { additionalDirectoriesRoot } : {}),
      });
    if (!existing) {
      this.#sessions.set(execution.sessionKey, {
        sessionId,
        ...(additionalDirectoriesRoot ? { additionalDirectoriesRoot } : {}),
      });
    }
    execution.sessionId = sessionId;
    let repairs = 0;
    for (;;) {
      signal.throwIfAborted();
      execution.toolIntakeOpen = !execution.bare;
      if (scope) this.#toolContexts.set(threadId, scope);
      const result = await this.#prompt(execution, client, sessionId, prompt, exposedTools);
      signal.throwIfAborted();
      const confirmation = execution.confirmation;
      if (confirmation) {
        const answers = deferred<Answers | undefined>();
        const disconnect = () => {
          execution.controller.abort(acpError("CREATOR_ACP_CONNECTION_CLOSED"));
          answers.resolve(undefined);
        };
        client.connectionSignal.addEventListener("abort", disconnect, { once: true });
        let selected: Answers | undefined;
        try {
          if (client.connectionSignal.aborted) disconnect();
          signal.throwIfAborted();
          await this.#pause(execution, confirmation.steps, answers.resolve);
          selected = await answers.promise;
        } finally {
          client.connectionSignal.removeEventListener("abort", disconnect);
        }
        signal.throwIfAborted();
        if (!selected) return;
        const applied = await confirmation.apply(selected);
        execution.confirmation = undefined;
        const cancelled = context.executionDecision || (isRecord(applied) && applied.status === "declined");
        if (cancelled) {
          await this.#reply(execution, context.messages!.cancelledReply);
          await this.#complete(execution, "end_turn", { status: "user_cancelled", toolName: confirmation.toolName });
          return;
        }
        await activity.log("acp_confirmation_applied", { toolName: confirmation.toolName, planHash: confirmation.planHash });
        prompt = "Creator Host executed the user's approved operation. Continue from this verified result.\n" + JSON.stringify(applied);
        continue;
      }
      if (!execution.bare && result.stopReason === "end_turn" && activity.revision > 0 && activity.validationRevision !== activity.revision) {
        const validation = await context.validation!.validate({});
        if (validation.status === "failed" && repairs < 2) {
          repairs++;
          const checks: { command: string; status: string; exitCode: number | null }[] = validation.checks;
          const failures = checks.filter(item => item.status === "failed").map(({ command, exitCode }) => ({ command, exitCode }));
          const { typeErrors, staticErrors, localizedDefaults } = validation.introduced;
          prompt = "Creator static validation failed. Repair only newly introduced errors and verify the current revision.\n"
            + JSON.stringify({ failures, typeErrors, staticErrors, localizedDefaults }).slice(0, 30_000);
          continue;
        }
      }
      await this.#complete(execution, result.stopReason);
      return;
    }
  }

  async #proposalResponse(execution: Execution, task: Promise<string>): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = task.finally(() => {
      execution.preparingConfirmation = false;
      clearTimeout(timer);
    });
    const preparing = new Promise<string>(resolve => {
      timer = setTimeout(() => resolve(JSON.stringify({ ok: true, result: {
        status: "preparing_user_confirmation", instruction: "End this prompt turn. Creator Host will check the plan before asking the user.",
      } })), 700);
    });
    const result = await Promise.race([settled, preparing]);
    if (execution.preparingConfirmation) {
      // A proposal that finishes after the immediate reply still has to
      // succeed before the run can show an approval question.
      execution.toolWork = settled.then(text => {
        if (!execution.confirmation) {
          const response: unknown = JSON.parse(text);
          if (!isRecord(response) || response.ok !== true) {
            const error = isRecord(response) && isRecord(response.error) ? response.error : {};
            execution.controller.abort(acpError(typeof error.code === "string" ? error.code : "CREATOR_ACP_PLAN_FAILED",
              typeof error.message === "string" ? error.message : undefined));
          }
        }
      }, error => execution.controller.abort(error));
    }
    return result;
  }

  async #prompt(
    execution: Execution,
    client: AcpClient,
    sessionId: string,
    prompt: string,
    exposedTools: ReadonlySet<string>,
  ) {
    const { context } = execution;
    const { signal, activity, threadId } = context;
    const policy = new AcpPermissionPolicy(exposedTools, { allowNativeTools: execution.bare, readOnly: context.readOnly });
    const mapper = new AcpEventMapper(event => this.#publish(execution, event), update => {
      if (!execution.bare && update.sessionUpdate === "current_mode_update" && unsafeModes.has(update.currentModeId.toLowerCase())) {
        execution.controller.abort(acpError("CREATOR_ACP_UNSAFE_MODE"));
        this.#sessions.delete(execution.sessionKey);
      }
      if (["current_mode_update", "available_commands_update", "usage_update"].includes(update.sessionUpdate)) {
        void activity.log("acp_session_update", { kind: update.sessionUpdate }).catch(() => {});
      }
    }, exposedTools);
    const abort = () => {
      this.pending.get(threadId)?.settle(undefined);
      client.cancel(sessionId);
    };
    signal.addEventListener("abort", abort, { once: true });
    execution.modelCalls++;
    try {
      signal.throwIfAborted();
      return await client.prompt(sessionId, prompt, {
        sessionUpdate: request => execution.view && !execution.pausing ? mapper.update(request.update) : Promise.resolve(),
        requestPermission: request => policy.request(request, signal),
        unstable_createElicitation: async request => {
          const feedback = policy.takeFeedback(request);
          if (signal.aborted || execution.pausing || this.pending.has(threadId) || execution.confirmation || execution.preparingConfirmation) return cancelForm;
          if (feedback) return feedback;
          const question = translateElicitation(request);
          if (!question) { await activity.log("acp_elicitation_unsupported"); return cancelForm; }
          const reply = deferred<CreateElicitationResponse>();
          await this.#pause(execution, question.steps, answers => reply.resolve(answers ? question.answer(answers) : cancelForm), mapper);
          return reply.promise;
        },
      });
    } finally {
      execution.toolIntakeOpen = false;
      await execution.toolWork;
      this.#toolContexts.delete(threadId);
      signal.removeEventListener("abort", abort);
      await mapper.close();
      execution.toolCalls += mapper.toolCalls;
      execution.textSent ||= mapper.textSent;
    }
  }

  async #pause(execution: Execution, steps: CreatorQuestionStep[], settle: Interrupt["settle"], mapper?: AcpEventMapper) {
    const view = execution.view;
    if (!view || execution.pausing) throw acpError("CREATOR_INTERRUPT_PENDING");
    execution.pausing = true;
    try {
      await mapper?.close();
      await execution.toolWork;
      execution.context.signal.throwIfAborted();
      const receipt = await execution.context.activity.persist();
      execution.context.signal.throwIfAborted();
      const id = randomUUID();
      this.pending.set(view.input.threadId, { id, steps, settle });
      await view.publish({ type: "CUSTOM", name: "on_interrupt", value: { id, reason: "human_input", metadata: { kind: "ask_user_question", steps } } });
      await view.publish({ type: "RUN_FINISHED", threadId: view.input.threadId, runId: view.input.runId, result: {
        runtime: "typescript", completion: "needs_user_input", ...(receipt.files.length ? { receipt } : {}),
        toolProtocol: { modelCalls: execution.modelCalls, toolCalls: execution.toolCalls + (mapper?.toolCalls ?? 0) },
      } });
      view.detach();
      execution.view = undefined;
      view.end.resolve();
    } finally { execution.pausing = false; }
  }

  #publish(execution: Execution, event: Record<string, unknown>) {
    return execution.view?.publish(event) ?? Promise.resolve();
  }

  async #reply(execution: Execution, delta: string) {
    const messageId = randomUUID();
    await this.#publish(execution, { type: "TEXT_MESSAGE_START", messageId, role: "assistant" });
    await this.#publish(execution, { type: "TEXT_MESSAGE_CONTENT", messageId, delta });
    await this.#publish(execution, { type: "TEXT_MESSAGE_END", messageId });
  }

  async #complete(execution: Execution, reason: PromptResponse["stopReason"], decision?: { status: string; toolName: string }) {
    const view = execution.view;
    if (!view) return;
    const { activity, signal } = execution.context;
    const context = execution.context;
    let noChange = decision;
    const outcome = context.noChangeOutcome;
    if (!noChange && reason === "end_turn" && outcome) {
      if (outcome.postconditions) {
        if ((await checkCreatorPostconditions(context, outcome.postconditions)).status === "satisfied") noChange = outcome;
      } else if (await isNoChangeEvidenceCurrent(context, outcome)) noChange = outcome;
    }
    if (!decision && reason === "end_turn" && context.requiredPostconditions) {
      context.sourceConditionsFailed = (await checkCreatorPostconditions(context, context.requiredPostconditions)).status !== "satisfied";
    }
    if (!decision && reason === "end_turn" && context.pluginPlans?.size) {
      const delivery = await context.hostTools?.get("inspect_ui_plugin_delivery")?.({});
      if (delivery) context.deliveries = delivery.deliveries;
    }
    const receipt = { ...await activity.persist(), ...(context.deliveries ? { pluginDeliveries: context.deliveries } : {}) };
    const changed = receipt.files.length > 0;
    const verified = receipt.verification.status === "changed-and-statically-verified";
    const incomplete = !changed && !activity.recoveries.length && !noChange &&
      ((!context.readOnly && context.completionEvidenceRequired) || !execution.textSent);
    let completion = reason === "cancelled" ? "stopped" : reason !== "end_turn" || incomplete || context.blocker ||
      context.sourceConditionsFailed || context.deliveries?.some(item => item.delivery.status === "blocked") ? "blocked"
      : changed && !verified ? "committed_unverified" : "success";
    if (!decision && changed && verified && this.verificationMode === "static_and_runtime") {
      const observed = await inspectRuntime(context, { refresh: true });
      const evidence = context.debugging?.runtimeView(observed) ?? observed;
      const passed = evidence.compositionFresh && !evidence.currentErrors.length;
      receipt.verification.verificationMode = "static_and_runtime";
      receipt.verification.runtimeStatus = passed ? "passed" : evidence.currentErrors.length ? "failed" : evidence.runtimeStatus;
      receipt.verification.status = passed ? "changed-and-verified" : "changed-unverified";
      if (!passed && completion !== "blocked") completion = evidence.currentErrors.length ? "blocked" : "committed_unverified";
    }
    signal.throwIfAborted();
    if (!decision && (completion === "blocked" || completion === "committed_unverified")) {
      await this.#reply(execution, changed ? context.messages!.changedIncomplete : context.messages!.unchangedIncomplete);
    }
    await view.publish({ type: "RUN_FINISHED", threadId: view.input.threadId, runId: view.input.runId, result: {
      runtime: "typescript", agentMode: this.mode, completion, executionPolicy: context.readOnly ? "read-only" : "domain-write",
      ...(activity.recoveries.length && !changed ? {} : { receipt }),
      ...(activity.recoveries.length ? { recoveries: activity.recoveries } : {}),
      ...(noChange ? { noChangeOutcome: { status: noChange.status, toolName: noChange.toolName } } : {}),
      ...(completion === "blocked" ? { creatorRunOutcome: { status: "failed", code: context.blocker?.code,
        changeStatus: changed ? "committed" : "none", changedPaths: receipt.files.map(file => file.path),
        toolErrors: context.toolObservations?.filter(item => item.status === "error").slice(-3) ?? [] } } : {}),
      toolProtocol: { modelCalls: execution.modelCalls, toolCalls: execution.toolCalls }, verificationMode: this.verificationMode,
    } });
  }

  async abandon(threadId: string, interruptId: string) {
    const pending = this.pending.get(threadId);
    const execution = this.#executions.get(threadId);
    if (!pending || pending.id !== interruptId || !execution) throw acpError("CREATOR_INTERRUPT_NOT_FOUND");
    this.pending.delete(threadId);
    // Keep the ACP session mapping intact: cancelling one pending question/turn does not
    // clear the conversation, so follow-up messages continue with prior context preserved.
    pending.settle(undefined);
    execution.controller.abort(acpError("CREATOR_INTERRUPT_ABANDONED"));
    await execution.tail.catch(() => {});
  }

  async dispose() {
    this.#disposed = true;
    this.#kernelSync?.dispose();
    for (const item of this.#executions.values()) {
      this.pending.get(item.context.threadId)?.settle(undefined);
      item.controller.abort(acpError("CREATOR_RUNTIME_DISPOSED"));
    }
    await this.#client?.dispose();
    await Promise.allSettled([...this.#executions.values()].map(item => item.tail));
  }
}
