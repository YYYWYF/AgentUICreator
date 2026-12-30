import type { CreateElicitationRequest, CreateElicitationResponse, RequestPermissionRequest, RequestPermissionResponse } from "@agentclientprotocol/sdk";
import { isRecord } from "../runtimeContract.js";
import { creatorMcpToolName } from "./mcpToolName.js";

const feedback = "本项目由 Agent UI Creator 托管，禁止使用内置写入、删除或终端执行工具，以防破坏 AppUIModel、受保护源码或丢失撤销事务。请改用已挂载的 creator MCP 领域工具（在 Harness 中带 creator_ 前缀，如 creator_edit_file、creator_create_ui_source_file、creator_mutate_app_ui_model、creator_validate_creator_changes；若工具延迟加载，请先通过工具搜索启用）。";
const cancelled = { outcome: { outcome: "cancelled" } } as const;
const nativeMutationNames = new Set([
  "edit_file", "write_file", "delete_file", "move_file", "execute",
  "bash", "shell", "run_command", "apply_patch", "patch", "edit", "write",
]);
const mutationKinds = new Set(["edit", "delete", "move", "execute"]);
const toolTokenPattern = /^([A-Za-z0-9_/:.-]+)(?:$|[ (])/u;
const exactToolTokenPattern = /^[A-Za-z0-9_/:.-]+$/u;

function unwrapMcpInvokeToolName(raw: Record<string, unknown>): string | undefined {
  const value = raw.tool_name;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "mcp_invoke" || !exactToolTokenPattern.test(trimmed)) return undefined;
  return trimmed;
}

export interface AcpPermissionPolicyOptions {
  readonly allowNativeTools?: boolean;
  readonly readOnly?: boolean;
}

export class AcpPermissionPolicy {
  readonly #registeredTools: ReadonlySet<string>;
  readonly #allowNativeTools: boolean;
  readonly #readOnly: boolean;
  #feedbackPending = 0;

  constructor(registeredTools: ReadonlySet<string>, options: AcpPermissionPolicyOptions = {}) {
    this.#registeredTools = registeredTools;
    this.#allowNativeTools = options.allowNativeTools === true;
    this.#readOnly = options.readOnly === true;
  }

  async request(request: RequestPermissionRequest, signal: AbortSignal): Promise<RequestPermissionResponse> {
    if (signal.aborted) return cancelled;
    const { toolCall, options } = request;
    const choose = (optionId: string): RequestPermissionResponse => !signal.aborted && options.some(option => option.optionId === optionId)
      ? { outcome: { outcome: "selected", optionId } } : cancelled;
    const selectAllow = (preferOnce = false): RequestPermissionResponse => {
      const option = preferOnce
        ? options.find(item => item.kind === "allow_once") ?? options.find(item => item.kind === "allow_always")
        : options.find(item => item.kind === "allow_always") ?? options.find(item => item.kind === "allow_once");
      return option ? choose(option.optionId) : cancelled;
    };
    const selectReject = (preferFeedback: boolean): RequestPermissionResponse => {
      if (preferFeedback) {
        const withFeedback = options.find(item => item.kind.startsWith("reject_") && item.optionId === "reject_with_feedback");
        if (withFeedback) {
          this.#feedbackPending++;
          return choose(withFeedback.optionId);
        }
      }
      const reject = options.find(item => item.kind === "reject_once") ?? options.find(item => item.kind.startsWith("reject_"));
      return reject ? choose(reject.optionId) : cancelled;
    };

    const raw = isRecord(toolCall.rawInput) ? toolCall.rawInput : {};
    const titleToken = typeof toolCall.title === "string" && toolCall.title.trim()
      ? toolTokenPattern.exec(toolCall.title.trim())?.[1]
      : undefined;
    const isDirectoryTrustOption = options.some(item => item.optionId === "allow_session");
    const isMcpGateway = titleToken === "mcp_invoke"
      && !mutationKinds.has(toolCall.kind ?? "")
      && !isDirectoryTrustOption;
    const candidates: string[] = [];
    if (isMcpGateway) {
      // Only unwrap rawInput.tool_name when the outer tool itself is the mcp_invoke gateway.
      // Never allow an unrelated or built-in tool to spoof a Creator tool via rawInput.
      const innerTool = unwrapMcpInvokeToolName(raw);
      candidates.push(innerTool ?? "mcp_invoke");
    } else if (titleToken) {
      candidates.push(titleToken);
    } else if (typeof raw.toolName === "string" && raw.toolName.trim()) {
      candidates.push(raw.toolName.trim());
    } else if (typeof raw.name === "string" && raw.name.trim()) {
      candidates.push(raw.name.trim());
    }

    if (this.#allowNativeTools) {
      const directoryTrust = isDirectoryTrustOption
        || candidates.some(name => name.toLowerCase() === "directory_trust");
      if (directoryTrust) return selectReject(false);
      if (this.#readOnly && (candidates.some(name => nativeMutationNames.has(name.toLowerCase())) || mutationKinds.has(toolCall.kind ?? ""))) {
        return selectReject(false);
      }
      return selectAllow(isMcpGateway);
    }

    if (candidates.length && candidates.every(name => creatorMcpToolName(name, this.#registeredTools) !== undefined)) {
      // Gateway calls use allow_once so per-tool Creator whitelist checks cannot be bypassed
      // by a session-wide allow rule keyed on the outer gateway tool name.
      return selectAllow(isMcpGateway);
    }
    if (candidates.some(name => nativeMutationNames.has(name.toLowerCase())) || mutationKinds.has(toolCall.kind ?? "")) {
      return selectReject(true);
    }
    // Fail closed on unknown external tools or directory-trust prompts.
    return selectReject(false);
  }

  takeFeedback(request: CreateElicitationRequest): CreateElicitationResponse | undefined {
    if (!this.#feedbackPending || request.mode !== "form") return;
    const keys = Object.keys(request.requestedSchema.properties ?? {});
    if (keys.length !== 1 || keys[0] !== "feedback") return;
    this.#feedbackPending--;
    return { action: "accept", content: { feedback } };
  }
}
