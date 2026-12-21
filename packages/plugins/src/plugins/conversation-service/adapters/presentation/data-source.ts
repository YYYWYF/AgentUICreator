// 定义会话数据源的读写方法和分页参数；具体 HTTP 或 SDK 请求由项目实现。
import type { ConversationDetail, ConversationSummary } from "./contract.js";

export const AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE =
  "agent-ui.conversation-data-source";

export interface ConversationDataSourceOptions {
  signal?: AbortSignal | undefined;
}

export interface ConversationListOptions extends ConversationDataSourceOptions {
  cursor?: string | undefined;
}

export interface ConversationListPage {
  conversations: ConversationSummary[];
  nextCursor: string | null;
}

// 历史会话数据源接口：由项目 services/conversations/data-source.ts 实现具体后端读写。
export interface ConversationDataSource {
  /** 未接入历史服务时，实时对话只在当前页面管理。 */
  readonly localOnly?: boolean;
  /** 保存重命名后的会话标题（可选）。 */
  rename?(
    id: string,
    title: string,
    options?: ConversationDataSourceOptions,
  ): Promise<void>;
  /** 归档会话（可选）。 */
  archive?(id: string, options?: ConversationDataSourceOptions): Promise<void>;
  /** 取消归档（可选）。 */
  unarchive?(
    id: string,
    options?: ConversationDataSourceOptions,
  ): Promise<void>;
  /** 删除指定历史会话。 */
  delete(id: string, options?: ConversationDataSourceOptions): Promise<void>;
  /** 获取会话列表：可直接返回数组，或返回 { conversations, nextCursor } 开启分页。 */
  list(options?: ConversationListOptions): Promise<ConversationSummary[] | ConversationListPage>;
  /** 获取单条会话的详情和完整历史消息。 */
  get(
    id: string,
    options?: ConversationDataSourceOptions,
  ): Promise<ConversationDetail>;
  /** 仅订阅已有运行，返回当前轮从头重放并跟随实时输出的 AG-UI SSE。 */
  stream?(id: string, options: { signal: AbortSignal }): Promise<Response>;
}

const unavailableMessage = "Conversation API endpoint is not configured.";

// 未配置后端地址时的兜底数据源：调用任意读写都会明确报错提示。
export function createUnavailableConversationDataSource(): ConversationDataSource {
  return {
    list: async () => Promise.reject(new Error(unavailableMessage)),
    get: async () => Promise.reject(new Error(unavailableMessage)),
    delete: async () => Promise.reject(new Error(unavailableMessage)),
  };
}

// 空数据源：用于尚未接入历史接口的应用，列表返回空数组。
export function createEmptyConversationDataSource(): ConversationDataSource {
  return {
    localOnly: true,
    list: async () => [],
    delete: async (id) => {
      throw new Error(
        `Conversation "${id}" does not exist in the empty data source.`,
      );
    },
    get: async (id) => {
      throw new Error(
        `Conversation "${id}" does not exist in the empty data source.`,
      );
    },
  };
}

declare module "@za38.03/agent-ui-runtime/contracts" {
  interface UIPluginServiceMap {
    [AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE]: ConversationDataSource;
  }
}
