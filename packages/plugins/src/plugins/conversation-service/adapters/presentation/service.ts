// 维护会话列表、详情缓存与加载状态；实际读写交给注入的数据源。
import { createConversationServiceThreadBinding } from "./thread-binding.js";
import type { ConversationThreadBindingFactory } from "@za38.03/agent-ui-runtime/plugin-api";
import type { ConversationDetail, ConversationSummary } from "./contract.js";
import type { ConversationDataSource, ConversationListPage } from "./data-source.js";

export const AGENT_UI_CONVERSATION_SERVICE = "agent-ui.conversations";

export type ConversationViewMode = "live" | "history";
export type ConversationLoadStatus = "idle" | "loading" | "ready" | "error";

// 会话列表与详情的当前状态快照：界面展示列表、加载状态和报错都从这里读取。
export interface ConversationSnapshot {
  mode: ConversationViewMode;
  conversations: ConversationSummary[];
  activeConversationId?: string | undefined;
  activeConversation?: ConversationDetail | undefined;
  listStatus: ConversationLoadStatus;
  detailStatus: ConversationLoadStatus;
  listError?: string | undefined;
  nextCursor?: string | null | undefined;
  listRevision?: number | undefined;
  loadMoreError?: string | undefined;
  detailError?: string | undefined;
  detailErrorConversationId?: string | undefined;
}

export interface ConversationService {
  readonly localOnly?: boolean;
  stream?: ConversationDataSource["stream"];
  getSnapshot(): ConversationSnapshot;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
  loadPage?(cursor: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  renameConversation?(id: string, title: string): Promise<void>;
  archiveConversation?(id: string): Promise<void>;
  unarchiveConversation?(id: string): Promise<void>;
  selectConversation(id: string): Promise<ConversationDetail | undefined>;
  /** 按会话 ID 单独拉取历史消息，不会打断其他正在加载的会话。 */
  loadConversation(id: string): Promise<ConversationDetail>;
  /** 只切换业务侧记录的选中 ID，不重新请求历史接口。 */
  showConversation(id: string): void;
  /** 切回到当前正在进行的实时会话。 */
  showLiveConversation(): void;
  /** 新建或切换会话后同步清理服务侧选中状态（不触发页面跳转）。 */
  resetForNewConversation(): void;
}

export interface ConversationServiceOptions {
  dataSource: ConversationDataSource;
}

export const EMPTY_CONVERSATION_SNAPSHOT: ConversationSnapshot = {
  mode: "live",
  conversations: [],
  listStatus: "idle",
  detailStatus: "idle",
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error && error.name === "AbortError";
}

// 创建会话管理服务：负责调用数据源接口、合并分页、缓存历史详情并通知界面更新。
export function createConversationService({
  dataSource,
}: ConversationServiceOptions): ConversationService & {
  dispose(): void;
} {
  let snapshot: ConversationSnapshot = { ...EMPTY_CONVERSATION_SNAPSHOT, listRevision: 0 };
  // 按会话 ID 独立缓存历史读取状态与请求控制器，避免切换会话时互相取消。
  const historyReads = new Map<
    string,
    {
      status: ConversationLoadStatus;
      detail?: ConversationDetail;
      error?: string;
      request?: AbortController;
    }
  >();
  let listRequest: AbortController | undefined;
  let hasLoadedMore = false;
  let detailRequest: AbortController | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();

  const emit = (): void => {
    if (!disposed) listeners.forEach((listener) => listener());
  };
  const update = (next: ConversationSnapshot): void => {
    if (disposed) return;
    snapshot = next;
    emit();
  };
  const resetToLiveState = (): void => {
    if (disposed) return;
    detailRequest?.abort();
    detailRequest = undefined;
    update({
      ...snapshot,
      mode: "live",
      activeConversationId: undefined,
      activeConversation: undefined,
      detailStatus: "idle",
      detailError: undefined,
      detailErrorConversationId: undefined,
    });
  };

  const normalizePage = (result: ConversationSummary[] | ConversationListPage): ConversationListPage =>
    Array.isArray(result) ? { conversations: result, nextCursor: null } : result;
  const mergeConversations = (first: ConversationSummary[], rest: ConversationSummary[]): ConversationSummary[] => {
    const items = new Map(first.map((item) => [item.id, item]));
    for (const item of rest) if (!items.has(item.id)) items.set(item.id, item);
    return [...items.values()];
  };

  // 先保存到业务接口，成功后再更新列表与缓存，避免界面显示未保存的结果。
  const changeConversation = async (
    id: string,
    patch: Partial<Pick<ConversationSummary, "title" | "status">>,
    persist: ((id: string) => Promise<void>) | undefined,
  ): Promise<void> => {
    const normalizedId = id.trim();
    if (!normalizedId) throw new Error("Conversation id must not be blank.");
    if (disposed) throw new Error("Conversation service was disposed.");
    if (persist === undefined)
      throw new Error("CONVERSATION_OPERATION_NOT_CONFIGURED");
    await persist(normalizedId);
    if (disposed) return;
    // 持久化完成前发出的列表请求，不能覆盖已经保存成功的结果。
    listRequest?.abort();
    listRequest = undefined;
    const read = historyReads.get(normalizedId);
    if (patch.title !== undefined && read?.detail !== undefined) {
      historyReads.set(normalizedId, {
        ...read,
        detail: { ...read.detail, title: patch.title },
      });
    }
    update({
      ...snapshot,
      conversations: snapshot.conversations.map((item) =>
        item.id === normalizedId ? { ...item, ...patch } : item,
      ),
      listRevision: (snapshot.listRevision ?? 0) + 1,
      listStatus:
        snapshot.listStatus === "loading" ? "idle" : snapshot.listStatus,
      ...(snapshot.activeConversation?.id === normalizedId &&
      patch.title !== undefined
        ? {
            activeConversation: {
              ...snapshot.activeConversation,
              title: patch.title,
            },
          }
        : {}),
    });
  };

  return {
    localOnly: dataSource.localOnly === true,
    stream: dataSource.stream?.bind(dataSource),
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async renameConversation(id, title) {
      const normalizedTitle = title.trim();
      if (!normalizedTitle)
        throw new Error("Conversation title must not be blank.");
      await changeConversation(
        id,
        { title: normalizedTitle },
        dataSource.rename === undefined
          ? undefined
          : (key) => dataSource.rename!(key, normalizedTitle),
      );
    },
    async archiveConversation(id) {
      await changeConversation(
        id,
        { status: "archived" },
        dataSource.archive === undefined
          ? undefined
          : (key) => dataSource.archive!(key),
      );
    },
    async unarchiveConversation(id) {
      await changeConversation(
        id,
        { status: "regular" },
        dataSource.unarchive === undefined
          ? undefined
          : (key) => dataSource.unarchive!(key),
      );
    },
    async deleteConversation(id) {
      const normalizedId = id.trim();
      if (normalizedId.length === 0)
        throw new Error("Conversation id must not be blank.");
      if (disposed) throw new Error("Conversation service was disposed.");
      await dataSource.delete(normalizedId);
      // 持久化成功后才使观察缓存失效；会话导航仍交给上游。
      listRequest?.abort();
      listRequest = undefined;
      historyReads.get(normalizedId)?.request?.abort();
      historyReads.delete(normalizedId);
      const deletingActive = snapshot.activeConversationId === normalizedId;
      if (deletingActive) {
        detailRequest?.abort();
        detailRequest = undefined;
      }
      update({
        ...snapshot,
        conversations: snapshot.conversations.filter(
          (item) => item.id !== normalizedId,
        ),
        listRevision: (snapshot.listRevision ?? 0) + 1,
        listStatus:
          snapshot.listStatus === "loading" ? "idle" : snapshot.listStatus,
        ...(deletingActive
          ? {
              mode: "live" as const,
              activeConversationId: undefined,
              activeConversation: undefined,
              detailStatus: "idle" as const,
              detailError: undefined,
              detailErrorConversationId: undefined,
            }
          : {}),
      });
    },
    // 刷新只保留最新请求，旧请求的返回值不能覆盖较新的列表。
    async refresh() {
      if (disposed) return;
      listRequest?.abort();
      const request = new AbortController();
      listRequest = request;
      update({
        ...snapshot,
        listStatus: "loading",
        listError: undefined,
        loadMoreError: undefined,
      });
      try {
        const page = normalizePage(await dataSource.list({ signal: request.signal }));
        if (listRequest !== request || request.signal.aborted || disposed)
          return;
        // 普通刷新只更新第一页，保留已经加载的后续页，
        // 也不回退分页游标；一次返回全量列表的数据源
        // 继续沿用原有的整体替换方式。
        const retainTail = hasLoadedMore && page.nextCursor !== null;
        const conversations = retainTail
          ? mergeConversations(page.conversations, snapshot.conversations)
          : page.conversations;
        if (!retainTail) hasLoadedMore = false;
        update({
          ...snapshot,
          conversations,
          nextCursor: retainTail ? snapshot.nextCursor : page.nextCursor,
          listRevision: (snapshot.listRevision ?? 0) + 1,
          listStatus: "ready",
          listError: undefined,
        });
      } catch (error) {
        if (
          listRequest !== request ||
          request.signal.aborted ||
          disposed ||
          isAbortError(error)
        )
          return;
        update({
          ...snapshot,
          listStatus: "error",
          listError: errorMessage(error),
        });
      } finally {
        if (listRequest === request) listRequest = undefined;
      }
    },
    async loadPage(cursor) {
      // 下一页：游标失效时停止读取；有效结果按会话标识合并，避免重复条目。
      if (disposed || cursor !== snapshot.nextCursor)
        throw new DOMException("Conversation page invalidated.", "AbortError");
      listRequest?.abort();
      const request = new AbortController();
      listRequest = request;
      update({ ...snapshot, loadMoreError: undefined });
      try {
        const page = normalizePage(await dataSource.list({ cursor, signal: request.signal }));
        if (disposed || listRequest !== request || request.signal.aborted)
          throw new DOMException("Conversation page invalidated.", "AbortError");
        hasLoadedMore = true;
        const conversations = new Map(snapshot.conversations.map((item) => [item.id, item]));
        for (const item of page.conversations) conversations.set(item.id, item);
        update({
          ...snapshot,
          conversations: [...conversations.values()],
          nextCursor: page.nextCursor,
        });
      } catch (error) {
        if (!disposed && listRequest === request && !request.signal.aborted && !isAbortError(error))
          update({ ...snapshot, loadMoreError: errorMessage(error) });
        throw error;
      } finally {
        if (listRequest === request) listRequest = undefined;
      }
    },
    async selectConversation(id) {
      // 选择历史会话并读取详情；只允许最新一次选择更新当前展示。
      const normalizedId = id.trim();
      if (normalizedId.length === 0 || disposed) return undefined;
      detailRequest?.abort();
      const request = new AbortController();
      detailRequest = request;
      const previousSnapshot = snapshot;
      update({
        ...snapshot,
        mode: "history",
        activeConversationId: normalizedId,
        activeConversation: undefined,
        detailStatus: "loading",
        detailError: undefined,
        detailErrorConversationId: undefined,
      });
      try {
        const detail = await dataSource.get(normalizedId, {
          signal: request.signal,
        });
        if (detailRequest !== request || request.signal.aborted || disposed) {
          return undefined;
        }
        update({
          ...snapshot,
          activeConversation: detail,
          detailStatus: "ready",
          detailError: undefined,
          detailErrorConversationId: undefined,
        });
        return detail;
      } catch (error) {
        if (
          detailRequest !== request ||
          request.signal.aborted ||
          disposed ||
          isAbortError(error)
        )
          return undefined;
        const previousId = previousSnapshot.activeConversationId;
        const previousSummary = snapshot.conversations.find(
          (item) => item.id === previousId,
        );
        const previousWasDeleted =
          previousSnapshot.conversations.some(
            (item) => item.id === previousId,
          ) && previousSummary === undefined;
        update({
          ...snapshot,
          mode: previousWasDeleted ? "live" : previousSnapshot.mode,
          activeConversationId: previousWasDeleted ? undefined : previousId,
          activeConversation: previousWasDeleted
            ? undefined
            : previousSnapshot.activeConversation === undefined
              ? undefined
              : {
                  ...previousSnapshot.activeConversation,
                  title:
                    previousSummary?.title ??
                    previousSnapshot.activeConversation.title,
                },
          detailStatus: "error",
          detailError: errorMessage(error),
          detailErrorConversationId: normalizedId,
        });
        return undefined;
      } finally {
        if (detailRequest === request) detailRequest = undefined;
      }
    },
    async loadConversation(id) {
      // 独立历史读取：每个会话单独保存请求与缓存，后台会话之间互不取消。
      if (disposed) throw new Error("Conversation service was disposed.");
      historyReads.get(id)?.request?.abort();
      const read = {
        status: "loading" as const,
        request: new AbortController(),
      };
      historyReads.set(id, read);
      if (snapshot.activeConversationId === id)
        update({
          ...snapshot,
          detailStatus: "loading",
          detailError: undefined,
          detailErrorConversationId: undefined,
        });
      try {
        const detail = await dataSource.get(id, {
          signal: read.request.signal,
        });
        if (
          disposed ||
          read.request.signal.aborted ||
          historyReads.get(id) !== read
        )
          throw new DOMException("History read invalidated.", "AbortError");
        historyReads.set(id, { status: "ready", detail });
        if (snapshot.activeConversationId === id)
          update({
            ...snapshot,
            activeConversation: detail,
            detailStatus: "ready",
            detailError: undefined,
            detailErrorConversationId: undefined,
          });
        return detail;
      } catch (error) {
        if (disposed || historyReads.get(id) !== read) throw error;
        historyReads.set(id, { status: "error", error: errorMessage(error) });
        if (snapshot.activeConversationId === id)
          update({
            ...snapshot,
            detailStatus: "error",
            detailError: errorMessage(error),
            detailErrorConversationId: id,
          });
        throw error;
      }
    },
    showConversation(id) {
      // 仅展示已加载的详情或其加载状态，不再次访问数据源。
      detailRequest?.abort();
      detailRequest = undefined;
      const read = historyReads.get(id);
      update({
        ...snapshot,
        mode: "history",
        activeConversationId: id,
        activeConversation: read?.detail,
        detailStatus: read?.status ?? "idle",
        detailError: read?.error,
        detailErrorConversationId: read?.status === "error" ? id : undefined,
      });
    },
    showLiveConversation() {
      resetToLiveState();
    },
    resetForNewConversation() {
      resetToLiveState();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listRequest?.abort();
      detailRequest?.abort();
      listRequest = undefined;
      detailRequest = undefined;
      for (const read of historyReads.values()) read.request?.abort();
      historyReads.clear();
      listeners.clear();
    },
  };
}

declare module "@za38.03/agent-ui-runtime/contracts" {
  interface UIPluginServiceMap {
    [AGENT_UI_CONVERSATION_SERVICE]: ConversationService;
  }
}

/** 由选定的会话服务实现提供标准运行时适配器。 */
export function createConversationThreadBindingFactory(
  service: ConversationService,
): ConversationThreadBindingFactory {
  return (options) => {
    const binding = createConversationServiceThreadBinding(
      options.initialThreadId ?? options.currentThreadId,
    );
    const detach = binding.attachConversationService(service);
    if (
      !options.initialThreadId &&
      options.currentThreadId &&
      !service
        .getSnapshot()
        .conversations.some((item) => item.id === options.currentThreadId)
    )
      binding.reserveThread?.(options.currentThreadId);
    return Object.assign(binding, { dispose: detach });
  };
}
