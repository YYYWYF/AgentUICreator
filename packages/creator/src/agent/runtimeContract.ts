import type { IncomingMessage, ServerResponse } from "node:http";
import type { CreatorRuntimeEngine } from "../shared.js";

export type CreatorToolRequest = "yst-login";

export interface AgentInput {
  threadId: string;
  runId: string;
  messages: unknown[];
  forwardedProps?: { creatorTools?: CreatorToolRequest; command?: { resume?: { interruptId: string; answers: Record<string, string[]> } } };
}

export type Publish = (event: Record<string, unknown>) => Promise<void>;

export interface CreatorRuntimeLike {
  readonly engine: CreatorRuntimeEngine;
  readonly kernelVersion?: string | undefined;
  readonly mode: string;
  readonly verificationMode: string;
  readonly behaviorVerificationEnabled: boolean;
  readonly pending: ReadonlyMap<string, unknown>;
  readonly diagnostics: Map<string, unknown>;
  run(input: AgentInput, signal: AbortSignal, publish: Publish, cancelMarker?: string): Promise<void>;
  abandon(threadId: string, interruptId: string): Promise<void>;
  handleMcpRequest?(req: IncomingMessage, res: ServerResponse): Promise<void>;
  dispose?(): Promise<void>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
