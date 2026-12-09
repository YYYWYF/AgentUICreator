export type AgentUIContextValue =
  | string | number | boolean | null
  | readonly AgentUIContextValue[]
  | { readonly [key: string]: AgentUIContextValue };

/** JSON business parameters carried in AG-UI forwardedProps.ctx. */
// Accept ordinary business interfaces; snapshot using standard JSON conversion.
export type AgentUIContext = Readonly<Record<string, unknown>>;

export interface AgentSendOptions {
  /** Shallow overrides for this user turn, including retries and continuations. */
  ctx?: AgentUIContext | undefined;
}

export class InvalidAgentUIContextError extends Error {
  readonly code = "AGENT_UI_INVALID_CTX";
  constructor() {
    super("AGENT_UI_INVALID_CTX");
    this.name = "InvalidAgentUIContextError";
  }
}

/** Detach caller-owned objects using standard JSON serialization semantics. */
export function snapshotAgentUIContext(ctx: AgentUIContext | undefined): AgentUIContext | undefined {
  if (ctx === undefined) return undefined;
  try {
    const snapshot: unknown = JSON.parse(JSON.stringify(ctx));
    return snapshot as AgentUIContext;
  } catch {
    throw new InvalidAgentUIContextError();
  }
}
