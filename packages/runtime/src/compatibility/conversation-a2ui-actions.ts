import type { AbstractAgent, RunAgentInput } from '@ag-ui/client';
import type { ThreadRuntime } from '@assistant-ui/react';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** True when forwardedProps carries a valid A2UI userAction continuation envelope. */
export function isA2uiActionContinuation(forwardedProps: unknown): boolean {
  const action = asRecord(asRecord(forwardedProps)?.a2uiAction);
  return asRecord(action?.userAction) !== undefined;
}

function readSurfaceId(operation: Record<string, unknown>, key: string): string | undefined {
  const payload = operation[key];
  return typeof payload === 'object' && payload !== null && 'surfaceId' in payload &&
    typeof payload.surfaceId === 'string' ? `a2ui:${payload.surfaceId}` : undefined;
}

export interface ConversationA2uiActionSource {
  has(toolCallId: string, artifact: unknown): boolean;
  subscribe(listener: () => void): () => void;
}

/** Only artifacts emitted by a live A2UI activity can grant submission. */
export class ConversationA2uiActions implements ConversationA2uiActionSource {
  private readonly listeners = new Set<() => void>();
  private readonly active = new Map<string, object>();
  private readonly pendingSurfaceIds = new Set<string>();
  private readonly snapshotMessageIds = new Set<string>();
  private readonly activityBuckets = new Set<string>();
  private lastTextMessageId: string | undefined;
  private run: { input: RunAgentInput; submitted: Map<string, object>; succeeded: boolean } | undefined;
  private beforeActivity: Set<object> | undefined;

  constructor(private readonly agent: Pick<AbstractAgent, 'subscribe'>,
    private readonly thread: Pick<ThreadRuntime, 'getState' | 'subscribe'>) {}

  has = (toolCallId: string, artifact: unknown): boolean =>
    typeof artifact === 'object' && artifact !== null && this.active.get(toolCallId) === artifact;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  start(): () => void {
    const subscription = this.agent.subscribe({
      onRunInitialized: ({ input }) => {
        this.snapshotMessageIds.clear();
        this.activityBuckets.clear();
        this.lastTextMessageId = undefined;
        this.resetPending();
        const isSubmission = isA2uiActionContinuation(input.forwardedProps);
        this.run = { input, submitted: isSubmission ? new Map(this.active) : new Map(), succeeded: false };
        if (!isSubmission) this.clear();
      },
      onRunFinishedEvent: ({ input, outcome }) => {
        if (this.run?.input === input) this.run.succeeded = outcome !== 'cancelled';
      },
      onRunFailed: ({ input }) => {
        if (this.run?.input === input) this.run.succeeded = false;
      },
      onRunFinalized: ({ input }) => {
        const run = this.run;
        if (run?.input !== input) return;
        this.run = undefined;
        if (!run.succeeded) return;
        // A failed submission leaves the same live artifacts available for a manual retry.
        let changed = false;
        for (const [id, artifact] of run.submitted) {
          if (this.active.get(id) === artifact) changed = this.active.delete(id) || changed;
        }
        if (changed) this.notify();
      },
      onMessagesSnapshotEvent: ({ event }) => {
        this.clear();
        for (const message of event.messages) this.snapshotMessageIds.add(message.id);
      },
      onTextMessageStartEvent: ({ event }) => { this.onTextMessage(event); },
      onTextMessageContentEvent: ({ event }) => { this.onTextMessage(event); },
      onActivitySnapshotEvent: ({ event }) => {
        if (event.activityType !== 'a2ui-surface') return;
        const operations: unknown = asRecord(event.content)?.a2ui_operations;
        if (!Array.isArray(operations)) return;
        const bucket = event.messageId ?? 'a2ui:anonymous';
        if (event.replace === false && this.activityBuckets.has(bucket)) return;
        this.activityBuckets.add(bucket);
        this.beforeActivity ??= new Set([...this.readArtifacts()].map(candidate => candidate.artifact));
        let changed = false;
        for (const operation of operations as unknown[]) {
          if (typeof operation !== 'object' || operation === null) continue;
          const entry = operation as Record<string, unknown>;
          for (const key of ['createSurface', 'updateComponents', 'updateDataModel'] as const) {
            const id = readSurfaceId(entry, key);
            if (id !== undefined) this.pendingSurfaceIds.add(id);
          }
          const deleted = readSurfaceId(entry, 'deleteSurface');
          if (deleted === undefined) continue;
          this.pendingSurfaceIds.delete(deleted);
          const previous = this.active.get(deleted);
          if (previous === undefined) continue;
          this.beforeActivity.add(previous);
          this.active.delete(deleted);
          changed = true;
        }
        if (changed) this.notify();
      },
    });
    const unsubscribe = this.thread.subscribe(() => {
      if (this.beforeActivity === undefined) return;
      const candidates = new Map<string, object>();
      const removed = new Set(this.active.keys());
      for (const { messageId, toolCallId, artifact } of this.readArtifacts()) {
        if (this.active.get(toolCallId) === artifact) removed.delete(toolCallId);
        if (!this.pendingSurfaceIds.has(toolCallId) || this.snapshotMessageIds.has(messageId) ||
            this.beforeActivity.has(artifact)) continue;
        candidates.set(toolCallId, artifact);
      }
      // Full activity snapshots can retract previously rendered surfaces by omission.
      let changed = false;
      for (const toolCallId of removed) changed = this.active.delete(toolCallId) || changed;
      for (const [toolCallId, artifact] of candidates) {
        if (this.active.get(toolCallId) === artifact) continue;
        this.active.set(toolCallId, artifact);
        changed = true;
      }
      // assistant-ui may publish the update after AG-UI delivers RUN_FINISHED.
      if (!this.thread.getState().isRunning) this.resetPending();
      if (changed) this.notify();
    });
    return () => {
      subscription.unsubscribe();
      unsubscribe();
      this.run = undefined;
      this.clear();
    };
  }

  private onTextMessage(event: { messageId?: string | undefined; subagentRunId?: string | undefined }): void {
    if (event.subagentRunId !== undefined || !event.messageId) return;
    // The pinned upstream aggregator resets activity buckets on a distinct root text message.
    if (this.lastTextMessageId !== undefined && this.lastTextMessageId !== event.messageId) this.activityBuckets.clear();
    this.lastTextMessageId = event.messageId;
  }

  private *readArtifacts(): Iterable<{ messageId: string; toolCallId: string; artifact: object }> {
    for (const message of this.thread.getState().messages) {
      if (message.role !== 'assistant') continue;
      for (const part of message.content) {
        if (part.type === 'tool-call' && part.toolName === 'present' && part.toolCallId.startsWith('a2ui:') &&
            typeof part.artifact === 'object' && part.artifact !== null && 'a2ui' in part.artifact && Array.isArray(part.artifact.a2ui)) {
          yield { messageId: message.id, toolCallId: part.toolCallId, artifact: part.artifact };
        }
      }
    }
  }

  private clear(): void {
    this.resetPending();
    if (this.active.size === 0) return;
    this.active.clear();
    this.notify();
  }

  private resetPending(): void {
    this.beforeActivity = undefined;
    this.pendingSurfaceIds.clear();
  }

  private notify(): void { for (const listener of this.listeners) listener(); }
}
