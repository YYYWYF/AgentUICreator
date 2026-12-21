// 把业务会话服务接到 Runtime 的 Thread 接口，保持会话 ID 与历史消息对应。
import type { ConversationService, ConversationSnapshot } from "./service.js";
import type {
  ConversationLoadedThread,
  ConversationMessage,
  ConversationThreadBinding,
  ConversationThreadListItem,
  ConversationThreadListSnapshot,
} from "@za38.03/agent-ui-runtime";

import { projectConversationDetail } from "./conversation-history-projector.js";
import type { ConversationSummary } from "./contract.js";

export interface ConversationServiceThreadBinding<TState = unknown>
  extends ConversationThreadBinding<TState> {
  getThreadListSnapshot(): ConversationThreadListSnapshot;
  selectThread(threadId: string): Promise<ConversationLoadedThread<TState>>;
  attachConversationService(service: ConversationService): () => void;
}

export class ConversationThreadSelectionDisabledError extends Error {
  readonly code = "AGENT_UI_CONVERSATION_SELECTION_DISABLED";

  constructor(threadId: string) {
    super(`Conversation "${threadId}" is disabled and cannot be selected.`);
    this.name = "ConversationThreadSelectionDisabledError";
  }
}

function sameCustom(
  left: Record<string, unknown> | undefined,
  right: Record<string, unknown> | undefined,
): boolean {
  const leftKeys = Object.keys(left ?? {});
  const rightKeys = Object.keys(right ?? {});
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => left?.[key] === right?.[key]);
}

function sameItem<TStatus extends "regular" | "archived">(
  left: ConversationThreadListItem<TStatus>,
  right: ConversationThreadListItem<TStatus>,
): boolean {
  return (
    left.id === right.id &&
    left.status === right.status &&
    left.title === right.title &&
    left.lastMessageAt?.getTime() === right.lastMessageAt?.getTime() &&
    sameCustom(left.custom, right.custom)
  );
}

function sameItems<TStatus extends "regular" | "archived">(
  left: readonly ConversationThreadListItem<TStatus>[],
  right: readonly ConversationThreadListItem<TStatus>[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index];
      return other !== undefined && sameItem(item, other);
    })
  );
}

function sameListSnapshot(
  left: ConversationThreadListSnapshot,
  right: ConversationThreadListSnapshot,
): boolean {
  return (
    left.isLoading === right.isLoading &&
    left.nextCursor === right.nextCursor &&
    left.revision === right.revision &&
    sameItems(left.threads, right.threads) &&
    sameItems(left.archivedThreads, right.archivedThreads)
  );
}

function conversationCustom(
  item: ConversationSummary,
): Record<string, unknown> {
  return {
    ...(item.group === undefined ? {} : { group: item.group }),
    ...(item.updatedAt === undefined ? {} : { updatedAt: item.updatedAt }),
    ...(item.disabled === true ? { agentUiDisabled: true } : {}),
  };
}

function historyItem<TStatus extends "regular" | "archived">(
  item: ConversationSummary,
  status: TStatus,
): ConversationThreadListItem<TStatus> {
  const updatedAt = item.updatedAt === undefined ? undefined : new Date(item.updatedAt);
  const lastMessageAt = updatedAt !== undefined && Number.isFinite(updatedAt.getTime()) ? updatedAt : undefined;
  return {
    id: item.id,
    status,
    title: item.title,
    ...(lastMessageAt === undefined ? {} : { lastMessageAt }),
    custom: conversationCustom(item),
  };
}

// 将业务摘要转换成 Runtime 列表数据，普通会话与归档会话分别展示。
function createListSnapshot(
  serviceSnapshot: ConversationSnapshot | undefined,
  revision?: object,
): ConversationThreadListSnapshot {
  const histories = serviceSnapshot?.conversations ?? [];
  return {
    isLoading: serviceSnapshot?.listStatus === "loading",
    nextCursor: serviceSnapshot?.nextCursor ?? undefined,
    revision,
    threads: histories
      .filter((item) => item.status !== "archived")
      .map((item) => historyItem(item, "regular")),
    archivedThreads: histories
      .filter((item) => item.status === "archived")
      .map((item) => historyItem(item, "archived")),
  };
}

function emptyLoadedThread<TState>(): ConversationLoadedThread<TState> {
  return { messages: [] };
}

// 历史中只有调用、没有结果时，assistant-ui 会推断为等待前端操作。
// 历史调用只标记结果缺失，保留原调用及同一消息中已返回的结果。
function asReadOnlyHistory(message: ConversationMessage): ConversationMessage {
  const { status } = message;
  if (
    message.role !== "assistant" ||
    typeof status !== "object" || status === null ||
    !("type" in status) || status.type !== "requires-action" ||
    !("reason" in status) || status.reason !== "tool-calls"
  ) return message;

  const pending = message.content.filter(part => part.type === "tool-call" && part.result === undefined);
  if (!pending.length || pending.some(part =>
    part.approval != null || part.interrupt != null || part.decisionRequest != null
  )) return message;

  return { ...message, status: { type: "incomplete", reason: "tool-calls" } };
}

// 运行时桥接入口：把业务历史列表接到标准会话生命周期和恢复能力。
export function createConversationServiceThreadBinding<TState = unknown>(
  initialThreadId?: string,
): ConversationServiceThreadBinding<TState> {
  let activeThreadId: string = initialThreadId ?? crypto.randomUUID();
  const ephemeralThreadIds = new Set<string>(
    initialThreadId === undefined ? [activeThreadId] : [],
  );
  let conversationService: ConversationService | undefined;
  let serviceUnsubscribe: (() => void) | undefined;
  let threadListSnapshot = createListSnapshot(undefined);
  let listRevision: number | undefined;
  let revision: object | undefined;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const hasPersistedThread = (id: string) =>
    conversationService
      ?.getSnapshot()
      .conversations.some((item) => item.id === id) === true;
  const reconcileEphemeralThreads = () => {
    for (const id of ephemeralThreadIds) {
      if (hasPersistedThread(id)) ephemeralThreadIds.delete(id);
    }
  };
  const rebuild = () => {
    reconcileEphemeralThreads();
    const snapshot = conversationService?.getSnapshot();
    if (snapshot?.listRevision !== listRevision) {
      listRevision = snapshot?.listRevision;
      revision = listRevision === undefined ? undefined : {};
    }
    const next = createListSnapshot(snapshot, revision);
    if (sameListSnapshot(threadListSnapshot, next)) return;
    threadListSnapshot = next;
    emit();
  };
  const getThreadIsDisabled = (id: string) =>
    conversationService
      ?.getSnapshot()
      .conversations.find((item) => item.id === id)?.disabled === true;
  const loadThread = async (
    id: string,
  ): Promise<ConversationLoadedThread<TState>> => {
    if (getThreadIsDisabled(id))
      throw new ConversationThreadSelectionDisabledError(id);
    if (ephemeralThreadIds.has(id) && !hasPersistedThread(id))
      return emptyLoadedThread<TState>();
    ephemeralThreadIds.delete(id);
    if (conversationService === undefined)
      throw new Error("Conversation service is unavailable.");
    const detail = await conversationService.loadConversation(id);
    const messages = projectConversationDetail(detail);
    const connect = detail.status === "running"
      ? conversationService.stream?.bind(conversationService, id)
      : undefined;
    const state = detail.agentState as TState | undefined;
    return {
      messages: messages.map(asReadOnlyHistory),
      ...(state === undefined ? {} : { state }),
      ...(connect === undefined ? {} : { connect }),
    };
  };
  const activateThread = (id: string) => {
    if (activeThreadId === id) return;
    activeThreadId = id;
    if (ephemeralThreadIds.has(id) && !hasPersistedThread(id)) {
      conversationService?.showLiveConversation();
    } else {
      ephemeralThreadIds.delete(id);
      conversationService?.showConversation(id);
    }
    emit();
  };
  return {
    getThreadId: () => activeThreadId,
    getIsDisabled: () => getThreadIsDisabled(activeThreadId),
    getThreadIsDisabled,
    getThreadIsNew: (id) => ephemeralThreadIds.has(id) && !hasPersistedThread(id),
    loadThread,
    activateThread,
    reserveThread: (id) => {
      ephemeralThreadIds.add(id);
    },
    async initializeThread(id) {
      // 这里只预留会话标识；首次 AG-UI 请求才创建后端记录。
      ephemeralThreadIds.add(id);
      return id;
    },
    onThreadRunStarted(id) {
      // 后端已接受这条会话的请求，无需等历史列表刷新才允许删除。
      if (!conversationService?.localOnly) ephemeralThreadIds.delete(id);
    },
    async deleteThread(id) {
      if (ephemeralThreadIds.has(id) && !hasPersistedThread(id)) {
        ephemeralThreadIds.delete(id);
        return;
      }
      if (conversationService === undefined)
        throw new Error("Conversation service is unavailable.");
      await conversationService.deleteConversation(id);
      ephemeralThreadIds.delete(id);
    },
    async renameThread(id, title) {
      // 尚未持久化的会话由标准页面内会话列表管理。
      // 历史数据源只接收属于自身已有记录的修改请求。
      if (ephemeralThreadIds.has(id) && !hasPersistedThread(id)) return;
      if (conversationService?.renameConversation === undefined)
        throw new Error("CONVERSATION_OPERATION_NOT_CONFIGURED");
      await conversationService.renameConversation(id, title);
    },
    async archiveThread(id) {
      if (ephemeralThreadIds.has(id) && !hasPersistedThread(id)) return;
      if (conversationService?.archiveConversation === undefined)
        throw new Error("CONVERSATION_OPERATION_NOT_CONFIGURED");
      await conversationService.archiveConversation(id);
    },
    async unarchiveThread(id) {
      if (ephemeralThreadIds.has(id) && !hasPersistedThread(id)) return;
      if (conversationService?.unarchiveConversation === undefined)
        throw new Error("CONVERSATION_OPERATION_NOT_CONFIGURED");
      await conversationService.unarchiveConversation(id);
    },
    async getThreadMetadata(id) {
      const summary = conversationService
        ?.getSnapshot()
        .conversations.find((item) => item.id === id);
      if (summary !== undefined)
        return historyItem(summary, summary.status ?? "regular");
      if (conversationService === undefined)
        throw new Error("Conversation service is unavailable.");
      const detail = await conversationService.loadConversation(id);
      return { id, status: "regular", title: detail.title };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getThreadListSnapshot: () => threadListSnapshot,
    async loadThreadListPage(after) {
      if (conversationService?.loadPage === undefined)
        throw new Error("CONVERSATION_PAGINATION_NOT_CONFIGURED");
      await conversationService.loadPage(after);
      return threadListSnapshot;
    },
    attachConversationService(service) {
      serviceUnsubscribe?.();
      conversationService = service;
      listRevision = undefined;
      revision = undefined;
      rebuild();
      serviceUnsubscribe = service.subscribe(rebuild);
      return () => {
        if (conversationService !== service) return;
        serviceUnsubscribe?.();
        serviceUnsubscribe = undefined;
        conversationService = undefined;
        rebuild();
      };
    },
    async selectThread(id) {
      const loaded = await loadThread(id);
      activateThread(id);
      return loaded;
    },
    async createNewThread() {
      const id = crypto.randomUUID();
      ephemeralThreadIds.add(id);
      activateThread(id);
      return id;
    },
  };
}
