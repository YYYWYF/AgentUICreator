/** Replaces the shared state using the latest snapshot of the selected thread. */
export type AgentStateUpdater<TState> = (previous: TState | undefined) => TState;
export type AgentStateUpdate<TState> = TState | AgentStateUpdater<TState>;

/** Keep updater inference even when the default state type is unknown. */
export interface AgentStateSetter<TState = unknown> {
  (update: AgentStateUpdater<TState>): void;
  (state: TState): void;
  (next: AgentStateUpdate<TState>): void;
}

export function resolveAgentStateUpdate<TState>(next: AgentStateUpdate<TState>, previous: TState | undefined): TState {
  return typeof next === "function" ? (next as AgentStateUpdater<TState>)(previous) : next;
}
