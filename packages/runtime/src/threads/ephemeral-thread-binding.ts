import type { ConversationThreadBinding } from "./types.js";

export function createEphemeralConversationThreadBinding(initialThreadId?: string): ConversationThreadBinding {
  let threadId = initialThreadId ?? crypto.randomUUID();
  const newThreadIds = new Set<string>(initialThreadId === undefined ? [threadId] : []);
  const listeners = new Set<() => void>();

  return {
    getThreadId: () => threadId,
    getThreadIsNew: id => newThreadIds.has(id),
    reserveThread: id => { newThreadIds.add(id); },
    activateThread(id) {
      if (threadId === id) return;
      threadId = id;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async createNewThread() {
      threadId = crypto.randomUUID();
      newThreadIds.add(threadId);
      for (const listener of listeners) listener();
      return threadId;
    },
  };
}
