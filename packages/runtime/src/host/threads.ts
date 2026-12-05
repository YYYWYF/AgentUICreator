import type { AgentRuntime, AgentRuntimeSnapshot, AgentUserInput, AgentInterruptResponse, AgentStateSetter } from "@za38.03/agent-ui-core";
import type { AgentComposerController } from "../composer.js";
import { createComposerProxy } from "../compatibility/conversation-composer.js";
import type { AgentUISendOptions } from "../contracts/index.js";
export type { AgentUISendOptions } from "../contracts/index.js";
/** A handle to one upstream-owned thread. Reading it never navigates the UI. */
export interface AgentUIThread<TState = unknown> {
  getSnapshot(): AgentRuntimeSnapshot<TState>;
  setState: AgentStateSetter<TState>;
  readonly composer: AgentComposerController;
  subscribe(listener: () => void): () => void;
  subscribeApplicationEvents: AgentRuntime["subscribeApplicationEvents"];
  sendMessage(input: string | AgentUserInput, options?: AgentUISendOptions): Promise<void>;
  resumeInterrupts(responses: AgentInterruptResponse[]): Promise<void>;
  abortRun(): void;
}

/** Installed by the canonical conversation provider, not by Plugins. */
export interface AgentUIThreadNavigation {
  createThread(): Promise<string>;
  openThread(threadId: string): Promise<void>;
  /** Send the native draft, including its attachments and quote. */
  sendComposer(options?: AgentUISendOptions): Promise<void>;
}

export type AgentUIThreadRuntime<TState = unknown> = Omit<AgentRuntime<TState>, "sendMessage"> & Pick<AgentUIThread<TState>, "sendMessage"> & {
  readonly composer?: AgentComposerController | undefined;
};

/** Observation and delegation only; assistant-ui owns storage and lifetime. */
export class HostThreads {
  private sources = new Map<string, AgentUIThread>();
  private snapshot: readonly AgentRuntimeSnapshot[] = [];
  private listeners = new Set<() => void>();
  navigation: AgentUIThreadNavigation | undefined;
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  get = (id: string) => this.sources.get(id);
  private publish = () => {
    this.snapshot = [...this.sources.values()].map(source => source.getSnapshot());
    for (const listener of [...this.listeners]) listener();
  };
  register(runtime: AgentUIThreadRuntime) {
    let id = runtime.getSnapshot().conversation.id;
    const assertCurrent = () => {
      if (this.sources.get(id) !== handle) throw new Error("AGENT_UI_SESSION_ENDED");
    };
    // Upstream may commit the replacement bridge before retiring the previous
    // one (including optimistic identity promotion). Cleanup is owner-checked.
    const handle: AgentUIThread = {
      getSnapshot: runtime.getSnapshot.bind(runtime), subscribe: runtime.subscribe.bind(runtime),
      setState: next => { assertCurrent(); runtime.setState(next); },
      composer: createComposerProxy(() => {
        assertCurrent();
        if (!runtime.composer) throw new Error("AGENT_UI_COMPOSER_UNAVAILABLE");
        return runtime.composer;
      }),
      subscribeApplicationEvents: runtime.subscribeApplicationEvents.bind(runtime),
      sendMessage: runtime.sendMessage.bind(runtime), resumeInterrupts: runtime.resumeInterrupts.bind(runtime),
      abortRun: runtime.abort.bind(runtime),
    };
    this.sources.set(id, handle);
    const unsubscribe = runtime.subscribe(() => {
      const nextId = runtime.getSnapshot().conversation.id;
      if (nextId !== id) {
        const ownsEntry = this.sources.get(id) === handle;
        if (ownsEntry) this.sources.delete(id);
        id = nextId;
        if (ownsEntry && !this.sources.has(id)) this.sources.set(id, handle);
      }
      this.publish();
    });
    this.publish();
    return () => {
      unsubscribe();
      if (this.sources.get(id) !== handle) return;
      this.sources.delete(id);
      this.publish();
    };
  }
}
