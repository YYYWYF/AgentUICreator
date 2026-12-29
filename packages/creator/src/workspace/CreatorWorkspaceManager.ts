import { inspectWorkspaceHost, readCompatibilityBinding, planCompatibilityProject, initializeCompatibilityProject, buildCompatibilityProject } from "@za38.03/agent-ui-creator/project/host";
import { ensureManagedOperator } from "@za38.03/agent-ui-creator/project";
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { major, valid } from "semver";

import type { CreatorProcessManager } from "../CreatorProcessManager.js";
import type {
  CreatorProjectInspection,
  CreatorProjectSetupValidation,
  CreatorRuntimeManagerFactory,
  CreatorSetupContext,
  CreatorSetupIntegration,
  CreatorWorkspaceDescriptor,
  CreatorWorkspaceInitializeInput,
  CreatorWorkspaceSetupInfo,
  CreatorWorkspaceState,
} from "./types.js";

export class CreatorWorkspaceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "CreatorWorkspaceError";
  }
}

function nativeWorkspace(workspace: CreatorWorkspaceDescriptor): CreatorWorkspaceDescriptor {
  const { hostFramework, hostProjectRoot, ...native } = workspace;
  return native;
}

export class CreatorWorkspaceManager {
  readonly #compatibility: boolean;
  readonly #ensureOperator: typeof ensureManagedOperator;
  readonly #inspect: (projectRoot: string) => Promise<CreatorProjectInspection>;
  readonly #inspectForOpen: (projectRoot: string) => Promise<CreatorProjectInspection>;
  readonly #initialize: (input: CreatorWorkspaceInitializeInput & { projectRoot: string }) => Promise<unknown>;
  readonly #validateSetup: (input: CreatorWorkspaceInitializeInput & { projectRoot: string }) => Promise<CreatorProjectSetupValidation>;
  readonly #suggestSourceRoot: (projectRoot: string) => Promise<string>;
  readonly #createRuntime: CreatorRuntimeManagerFactory;
  #state: CreatorWorkspaceState = { status: "none" };
  #runtime: CreatorProcessManager | undefined;
  #activeRequests = new Set<() => void>();
  #mutationPending = false;
  #developmentRestartPending = false;
  #developmentRestartReady = false;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    inspectProject: (projectRoot: string) => Promise<CreatorProjectInspection>;
    inspectProjectForOpen?: (projectRoot: string) => Promise<CreatorProjectInspection>;
    initializeProject: (input: CreatorWorkspaceInitializeInput & { projectRoot: string }) => Promise<unknown>;
    validateProjectSetup: (input: CreatorWorkspaceInitializeInput & { projectRoot: string }) => Promise<CreatorProjectSetupValidation>;
    suggestSourceRoot: (projectRoot: string) => Promise<string>;
    createRuntimeManager: CreatorRuntimeManagerFactory;
    ensureOperator?: typeof ensureManagedOperator;
    compatibility?: boolean;
  }) {
    this.#compatibility = options.compatibility ?? false;
    this.#ensureOperator = options.ensureOperator ?? ensureManagedOperator;
    this.#inspect = options.inspectProject;
    this.#inspectForOpen = options.inspectProjectForOpen ?? options.inspectProject;
    this.#initialize = options.initializeProject;
    this.#validateSetup = options.validateProjectSetup;
    this.#suggestSourceRoot = options.suggestSourceRoot;
    this.#createRuntime = options.createRuntimeManager;
  }

  getState(): CreatorWorkspaceState { return this.#state; }

  /** Read after admitted project operations settle, rather than exposing their
   * temporary none/starting state to a freshly mounted panel. No worker restart. */
  async readSettledState(): Promise<CreatorWorkspaceState> {
    await this.#queue;
    return this.#state;
  }

  hasActiveCreatorRequests(): boolean { return this.#activeRequests.size > 0; }

  runProjectOperation<T>(workspaceId: string, operation: (projectRoot: string) => Promise<T>, options: { mutation?: boolean } = {}): Promise<T> {
    if (options.mutation && (this.#mutationPending || this.hasActiveCreatorRequests())) return Promise.reject(new CreatorWorkspaceError("CREATOR_COMMAND_BUSY", "CREATOR_COMMAND_BUSY"));
    if (options.mutation) this.#mutationPending = true;
    const result = this.#exclusive(async () => {
      const state = this.#state;
      if ((state.status !== "ready") || state.workspace.id !== workspaceId) {
        throw new CreatorWorkspaceError("CREATOR_WORKSPACE_CHANGED", "当前项目已改变，请刷新面板后重试。");
      }
      if (options.mutation && this.hasActiveCreatorRequests()) throw new CreatorWorkspaceError("CREATOR_COMMAND_BUSY", "CREATOR_COMMAND_BUSY");
      // A detached browser no longer implies an idle Agent process.
      if (options.mutation && await this.#runtime?.isBusy?.()) throw new CreatorWorkspaceError("CREATOR_COMMAND_BUSY", "CREATOR_COMMAND_BUSY");
      return operation(state.workspace.projectRoot);
    });
    return result.finally(() => { if (options.mutation) this.#mutationPending = false; });
  }

  trackRequest(abort: () => void): () => void {
    if (this.#mutationPending || this.#developmentRestartPending) throw new CreatorWorkspaceError("CREATOR_COMMAND_BUSY", "CREATOR_COMMAND_BUSY");
    this.#activeRequests.add(abort);
    return () => this.#activeRequests.delete(abort);
  }

  #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const guarded = () => {
      if (this.#developmentRestartPending) throw new CreatorWorkspaceError("CREATOR_COMMAND_BUSY", "CREATOR_COMMAND_BUSY");
      return operation();
    };
    const result = this.#queue.then(guarded, guarded);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /** Close admission and release an idle worker before workspace dev rebuilds.
   * Detached runs and paused decisions remain busy until completed or stopped. */
  prepareForDevelopmentRestart(): Promise<boolean> {
    if (this.#developmentRestartPending) return Promise.resolve(this.#developmentRestartReady);
    if (this.#mutationPending || this.hasActiveCreatorRequests()) return Promise.resolve(false);
    return this.#exclusive(async () => {
      if (this.#mutationPending || this.hasActiveCreatorRequests()) return false;
      const busy = await this.#runtime?.isBusy?.();
      // Health is asynchronous: a new stream may have arrived while it ran.
      if (busy || this.#mutationPending || this.hasActiveCreatorRequests()) return false;
      this.#developmentRestartPending = true;
      await this.#stopCurrent();
      this.#developmentRestartReady = true;
      return true;
    });
  }

  async #stopCurrent(): Promise<void> {
    for (const abort of this.#activeRequests) abort();
    this.#activeRequests.clear();
    const runtime = this.#runtime;
    this.#runtime = undefined;
    if (runtime !== undefined) await runtime.dispose();
  }

  async #inspectCurrent(workspace: CreatorWorkspaceDescriptor, options: {
    inspection?: CreatorProjectInspection;
    opening?: boolean;
  } = {}): Promise<CreatorWorkspaceState> {
    let inspection: CreatorProjectInspection;
    try {
      const inspect = options.opening ? this.#inspectForOpen : this.#inspect;
      inspection = options.inspection ?? await inspect(workspace.projectRoot);
    } catch (error) {
      const toolOutdated = typeof error === "object" && error !== null && "code" in error && error.code === "CREATOR_OPERATOR_RESTART_REQUIRED";
      if (toolOutdated && this.#state.status === "ready" && this.#state.workspace.id === workspace.id) {
        this.#state = { ...this.#state, runtime: { status: "unavailable", code: error.code as string,
          message: error instanceof Error ? error.message : String(error) } };
        return this.#state;
      }
      inspection = { status: "broken", issues: [{ code: typeof error === "object" && error !== null && "code" in error && error.code === "CREATOR_OPERATOR_RESTART_REQUIRED" ? error.code : "CREATOR_WORKSPACE_INSPECTION_FAILED", message: error instanceof Error ? error.message : String(error) }] };
    }
    // Source diagnostics do not prevent a coding Agent from repairing a
    // structurally validated project. Strict initialization still sees broken.
    if (inspection.status === "broken" && inspection.repairContext) {
      inspection = { status: "ready", ...inspection.repairContext, warnings: inspection.issues };
    }
    if (inspection.status === "ready") {
      // A completed in-place setup still belongs to the Host after a restart,
      // even when the Dock's runtime version is no longer available.
      if (workspace.hostFramework && !workspace.producerRoot) workspace = nativeWorkspace(workspace);
      const projectState = { status: inspection.status, workspace, project: inspection.projectConfig,
        ...(inspection.warnings === undefined ? {} : { warnings: inspection.warnings }) } as const;
      this.#state = { ...projectState, runtime: { status: "starting" } };
      try {
        await this.#ensureOperator(workspace.projectRoot);
        this.#runtime = this.#createRuntime(workspace.projectRoot);
        await this.#runtime.ensureStarted();
        this.#state = { ...projectState, runtime: { status: "ready" } };
      } catch (error) {
        try { await this.#runtime?.dispose(); } catch { /* Preserve the startup error. */ }
        this.#runtime = undefined;
        this.#state = { ...projectState, runtime: {
          status: "unavailable",
          code: typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : "CREATOR_RUNTIME_START_FAILED",
          message: error instanceof Error ? error.message : String(error),
        } };
      }
    } else if (inspection.status === "broken") {
      this.#state = { status: "broken", workspace, issues: inspection.issues };
    } else {
      this.#state = { status: "uninitialized", workspace };
    }
    return this.#state;
  }

  #requireUninitialized(): CreatorWorkspaceDescriptor {
    const state = this.#state;
    if (state.status === "uninitialized") return state.workspace;
    const code = state.status === "none" ? "CREATOR_WORKSPACE_REQUIRED"
      : state.status === "broken" ? "AGENT_UI_PROJECT_INVALID_STATE"
      : "AGENT_UI_PROJECT_ALREADY_INITIALIZED";
    throw new CreatorWorkspaceError(code, `Agent UI setup is unavailable while workspace status is ${state.status}.`);
  }

  #setupRoute(workspace: CreatorWorkspaceDescriptor, context: CreatorSetupContext): CreatorSetupIntegration | "choose" {
    if (context.workspaceId !== undefined && context.workspaceId !== workspace.id) {
      throw new CreatorWorkspaceError("CREATOR_WORKSPACE_CHANGED", "The selected project has changed.");
    }
    if (context.runtimeReactVersion !== undefined && (!context.workspaceId || !valid(context.runtimeReactVersion))) {
      throw new CreatorWorkspaceError("CREATOR_WORKSPACE_INPUT_INVALID", "Invalid Host React version.");
    }
    if (!this.#compatibility) return "react";
    if (workspace.producerRoot || workspace.hostFramework === "vue" || workspace.hostFramework === "html") return "bridge";
    if (context.runtimeReactVersion) return major(context.runtimeReactVersion) >= 18 ? "react" : "bridge";
    if (workspace.hostFramework === "legacy") return "choose";
    return workspace.hostFramework ? "bridge" : "react";
  }

  setupOptions(context: CreatorSetupContext = {}): Promise<Omit<CreatorWorkspaceSetupInfo, "modes">> {
    return this.#exclusive(async () => {
      const workspace = this.#requireUninitialized();
      const route = this.#setupRoute(workspace, context);
      if (route === "bridge") return { hostFramework: workspace.hostFramework ?? "react", suggestedSourceRoot: "agent-ui" };
      return { suggestedSourceRoot: await this.#suggestSourceRoot(workspace.projectRoot),
        ...(route === "choose" ? { requiresIntegrationChoice: true } : {}) };
    });
  }

  async suggestSourceRoot(): Promise<string> {
    return (await this.setupOptions()).suggestedSourceRoot;
  }

  #setupTarget(input: CreatorWorkspaceInitializeInput): CreatorWorkspaceDescriptor {
    const workspace = this.#requireUninitialized();
    const route = this.#setupRoute(workspace, input);
    if ((route === "choose" && !input.integration) ||
        (route !== "choose" && input.integration && input.integration !== route)) {
      throw new CreatorWorkspaceError("AGENT_UI_SETUP_INTEGRATION_REQUIRED", "Choose the integration for this project.");
    }
    if ((input.integration ?? route) === "bridge") {
      return { ...workspace, hostFramework: workspace.hostFramework ?? "react", hostProjectRoot: workspace.hostProjectRoot ?? workspace.projectRoot };
    }
    return nativeWorkspace(workspace);
  }

  validateSetup(input: CreatorWorkspaceInitializeInput): Promise<CreatorProjectSetupValidation> {
    return this.#exclusive(async () => {
      const { projectRoot, hostFramework } = this.#setupTarget(input);
      const result = hostFramework
        ? await planCompatibilityProject({ ...input, projectRoot }) : await this.#validateSetup({ ...input, projectRoot });
      return result.valid ? {
        ...result,
        sourceRoot: { ...result.sourceRoot, absolutePath: path.resolve(projectRoot, result.sourceRoot.normalized) },
      } : result;
    });
  }

  initializeProject(input: CreatorWorkspaceInitializeInput): Promise<CreatorWorkspaceState> {
    return this.#exclusive(async () => {
      let workspace = this.#setupTarget(input);
      try {
        if (Boolean(workspace.hostFramework)) {
          const result = await initializeCompatibilityProject({ ...input, projectRoot: workspace.hostProjectRoot ?? workspace.projectRoot });
          workspace = { ...workspace, projectRoot: result.projectRoot, producerRoot: result.producerRoot };
          this.#state = { status: "uninitialized", workspace };
        } else {
          const result = await this.#initialize({ ...input, projectRoot: workspace.projectRoot });
          if (typeof result === "object" && result !== null && "status" in result && result.status === "dependencies-prepared") {
            // Preparing package.json does not initialize project sources or start
            // the Operator. Keep the known setup state so the user can install.
            return this.#state;
          }
        }
      }
      catch (error) {
        if (typeof error === "object" && error !== null && "code" in error &&
            error.code === "AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED") {
          const inspected = await this.#inspectCurrent(workspace);
          if (inspected.status === "uninitialized") {
            this.#state = { status: "broken", workspace, issues: [{
              code: "AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED",
              message: "Initialized project still appears uninitialized; refresh before retrying.",
            }] };
          }
        }
        throw error;
      }
      let inspection: CreatorProjectInspection;
      try { inspection = await this.#inspect(workspace.projectRoot); }
      catch (error) {
        this.#state = { status: "broken", workspace, issues: [{ code: "AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED", message: "Initialized project inspection failed." }] };
        throw new CreatorWorkspaceError("AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED", error instanceof Error ? error.message : String(error));
      }
      if (inspection.status !== "ready") {
        this.#state = { status: "broken", workspace, issues: [{ code: "AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED", message: `Initialized project inspected as ${inspection.status}.` }] };
        throw new CreatorWorkspaceError("AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED", `Initialized Agent UI project inspected as ${inspection.status}.`);
      }
      return this.#inspectCurrent(workspace, { inspection });
    });
  }

  selectProject(projectRoot: string): Promise<CreatorWorkspaceState> {
    return this.#exclusive(async () => {
      const canonicalRoot = await realpath(projectRoot);
      if (!(await stat(canonicalRoot)).isDirectory()) {
        throw new CreatorWorkspaceError("CREATOR_WORKSPACE_NOT_DIRECTORY", "Project Root must be a directory.");
      }
      if ((this.#state.status === "ready") &&
          this.#state.runtime.status === "ready" && (this.#state.workspace.hostProjectRoot ?? this.#state.workspace.projectRoot) === canonicalRoot &&
          (!this.#state.workspace.hostFramework || (await readCompatibilityBinding(canonicalRoot))?.projectRoot === this.#state.workspace.projectRoot)) {
        try {
          await this.#ensureOperator(this.#state.workspace.projectRoot);
          return this.#state;
        } catch (error) {
          const previous = this.#state;
          await this.#stopCurrent();
          this.#state = { ...previous, runtime: {
            status: "unavailable", code: "CREATOR_OPERATOR_ENSURE_FAILED",
            message: error instanceof Error ? error.message : String(error),
          } };
          return this.#state;
        }
      }
      await this.#stopCurrent();
      this.#state = { status: "none" };
      let workspace: CreatorWorkspaceDescriptor = {
        id: createHash("sha256").update(canonicalRoot).digest("hex"),
        projectRoot: canonicalRoot,
        name: path.basename(canonicalRoot),
        displayPath: canonicalRoot,
      };
      const host = this.#compatibility ? await inspectWorkspaceHost(canonicalRoot) : undefined;
      if (host?.recommendedResource === "web-component-bridge") {
        const binding = await readCompatibilityBinding(canonicalRoot);
        workspace = { ...workspace, hostProjectRoot: canonicalRoot, hostFramework: host.framework as "vue" | "react" | "html" | "legacy",
          ...(binding ? { projectRoot: binding.projectRoot, producerRoot: binding.producerRoot } : {}) };
      }
      return this.#inspectCurrent(workspace, { opening: true });
    });
  }

  buildCompatibility(): Promise<unknown> {
    const state = this.#state;
    if (state.status !== "ready" || !state.workspace.hostFramework) return Promise.reject(new CreatorWorkspaceError("AGENT_UI_COMPATIBILITY_BINDING_INVALID", "AGENT_UI_COMPATIBILITY_BINDING_INVALID"));
    return this.runProjectOperation(state.workspace.id, root => buildCompatibilityProject(root), { mutation: true });
  }

  refresh(): Promise<CreatorWorkspaceState> {
    return this.#exclusive(async () => {
      if (this.#state.status === "none") return this.#state;
      let workspace = this.#state.workspace;
      if (workspace.hostProjectRoot) {
        const binding = await readCompatibilityBinding(workspace.hostProjectRoot);
        if (binding) workspace = { ...workspace, projectRoot: binding.projectRoot, producerRoot: binding.producerRoot };
      }
      await this.#stopCurrent();
      return this.#inspectCurrent(workspace);
    });
  }

  clear(): Promise<void> {
    // Cleanup remains available after development restart closes admission.
    const result = this.#queue.then(async () => {
      await this.#stopCurrent();
      this.#state = { status: "none" };
    });
    this.#queue = result.catch(() => undefined);
    return result;
  }

  ensureCreatorRuntime(): CreatorProcessManager {
    const state = this.#state;
    if (state.status !== "ready") {
      const code = state.status === "none" ? "CREATOR_WORKSPACE_REQUIRED"
        : state.status === "uninitialized" ? "CREATOR_WORKSPACE_NOT_INITIALIZED"
        : "CREATOR_WORKSPACE_INVALID";
      throw new CreatorWorkspaceError(code, `Creator is unavailable while workspace status is ${state.status}.`);
    }
    if (state.runtime.status !== "ready" || this.#runtime === undefined) throw new CreatorWorkspaceError("CREATOR_RUNTIME_UNAVAILABLE", state.runtime.status === "unavailable" ? state.runtime.message : "Creator runtime is unavailable.");
    return this.#runtime;
  }
}
