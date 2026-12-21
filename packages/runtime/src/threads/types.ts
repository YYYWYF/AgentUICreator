export interface ConversationMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly content: readonly Record<string, unknown>[];
  readonly metadata?: { readonly custom?: Readonly<Record<string, unknown>>; readonly [key: string]: unknown };
  readonly [key: string]: unknown;
}

export interface ConversationLoadedThread<TState = unknown> {
  messages: readonly ConversationMessage[];
  state?: TState | undefined;
  /** Rejoin this thread's server run through its original AG-UI SSE events. */
  connect?: ((options: { signal: AbortSignal }) => Promise<Response>) | undefined;
}

export interface ConversationThreadListItem<
  TStatus extends "regular" | "archived",
> {
  id: string;
  status: TStatus;
  title?: string | undefined;
  /** Last conversation activity, used by the canonical thread list's date groups. */
  lastMessageAt?: Date | undefined;
  custom?: Record<string, unknown> | undefined;
}

export interface ConversationThreadListSnapshot {
  isLoading?: boolean | undefined;
  nextCursor?: string | undefined;
  /** Page appends keep this token; external metadata refreshes replace it. */
  revision?: object | undefined;
  threads: readonly ConversationThreadListItem<"regular">[];
  archivedThreads: readonly ConversationThreadListItem<"archived">[];
}

/** AgentUICreator-owned identity seam. Persistence is deliberately optional. */
export interface ConversationThreadBinding<TState = unknown> {
  getThreadId(): string;
  getIsDisabled?(): boolean;
  getThreadIsDisabled?(threadId: string): boolean;
  /** True for an in-page, unpersisted conversation rather than restored history. */
  getThreadIsNew?(threadId: string): boolean;
  /** Load once per upstream-owned runtime, independently of navigation. */
  loadThread?(threadId: string): Promise<ConversationLoadedThread<TState>>;
  /** Synchronize business selection without loading or replacing runtime state. */
  activateThread?(threadId: string): void;
  reserveThread?(threadId: string): void;
  initializeThread?(threadId: string): Promise<string>;
  /** The Agent acknowledged a run for this request's bound thread ID. */
  onThreadRunStarted?(threadId: string): void;
  getThreadMetadata?(threadId: string): Promise<ConversationThreadListItem<"regular" | "archived">>;
  renameThread?(threadId: string, title: string): Promise<void>;
  archiveThread?(threadId: string): Promise<void>;
  unarchiveThread?(threadId: string): Promise<void>;
  deleteThread?(threadId: string): Promise<void>;
  subscribe(listener: () => void): () => void;
  createNewThread(): Promise<string>;
  getThreadListSnapshot?(): ConversationThreadListSnapshot;
  loadThreadListPage?(after: string): Promise<ConversationThreadListSnapshot>;
  selectThread?(
    threadId: string,
  ): Promise<ConversationLoadedThread<TState>>;
}
