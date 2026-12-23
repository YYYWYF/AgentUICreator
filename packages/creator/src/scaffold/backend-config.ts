import { readFile } from "node:fs/promises";
import { isMap, isScalar, parseDocument } from "yaml";

export type BackendConfigErrorCode =
  | "ZA38_BACKEND_CONFIG_READ_FAILED"
  | "ZA38_BACKEND_CONFIG_INVALID"
  | "ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS"
  | "ZA38_BACKEND_SPEC_READ_FAILED"
  | "ZA38_BACKEND_SPEC_INVALID"
  | "ZA38_BACKEND_AGENT_REQUIRED"
  | "ZA38_BACKEND_AGENT_NOT_FOUND";
export interface BackendConfigErrorDetails {
  agents?: readonly string[];
  requested?: string;
}
export class BackendConfigError extends Error {
  constructor(readonly code: BackendConfigErrorCode, readonly details: BackendConfigErrorDetails = {}) { super(code); }
}

const routeSegment = /[\\/\s?#\u0000-\u001f]/u;

function parseBackendAgents(source: string, invalid: "ZA38_BACKEND_CONFIG_INVALID" | "ZA38_BACKEND_SPEC_INVALID"): readonly string[] {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length || !isMap(document.contents) || document.contents.items.length === 0) throw new BackendConfigError(invalid);
  const names: string[] = [];
  for (const pair of document.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== "string" || !isMap(pair.value)) throw new BackendConfigError(invalid);
    const name = pair.key.value;
    if (!name || name.trim() !== name || name === "." || name === ".." || routeSegment.test(name)) throw new BackendConfigError(invalid);
    names.push(name);
  }
  return names;
}

export function chatEndpointForAgent(agent: string): string {
  return "/" + encodeURIComponent(agent) + "/chat-agui";
}

/** Top-level Agent names in a backend YAML, in document order. Nested model
 * hosts, URLs, prompts, and credentials are never used as frontend configuration. */
export function backendAgentNames(source: string): readonly string[] {
  return parseBackendAgents(source, "ZA38_BACKEND_SPEC_INVALID");
}

export function selectBackendAgent(names: readonly string[], requested: string | undefined): string {
  if (requested !== undefined) {
    if (!names.includes(requested)) throw new BackendConfigError("ZA38_BACKEND_AGENT_NOT_FOUND", { agents: names, requested });
    return requested;
  }
  if (names.length === 1) return names[0]!;
  throw new BackendConfigError("ZA38_BACKEND_AGENT_REQUIRED", { agents: names });
}

/** Only the top-level Agent name selects the chat endpoint for an existing
 * backend. The backend serves AG-UI v2 at `/<agent>/chat-agui`. */
export function backendChatEndpoint(source: string): string {
  const names = parseBackendAgents(source, "ZA38_BACKEND_CONFIG_INVALID");
  if (names.length !== 1) throw new BackendConfigError(names.length > 1 ? "ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS" : "ZA38_BACKEND_CONFIG_INVALID");
  return chatEndpointForAgent(names[0]!);
}

export async function readBackendChatEndpoint(file: string): Promise<string> {
  let source: string;
  try { source = await readFile(file, "utf8"); }
  catch { throw new BackendConfigError("ZA38_BACKEND_CONFIG_READ_FAILED"); }
  return backendChatEndpoint(source);
}

export async function readBackendAgentNames(file: string): Promise<readonly string[]> {
  let source: string;
  try { source = await readFile(file, "utf8"); }
  catch { throw new BackendConfigError("ZA38_BACKEND_SPEC_READ_FAILED"); }
  return backendAgentNames(source);
}
