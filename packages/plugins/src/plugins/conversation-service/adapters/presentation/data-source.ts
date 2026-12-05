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

export interface ConversationDataSource {
  rename?(
    id: string,
    title: string,
    options?: ConversationDataSourceOptions,
  ): Promise<void>;
  archive?(id: string, options?: ConversationDataSourceOptions): Promise<void>;
  unarchive?(
    id: string,
    options?: ConversationDataSourceOptions,
  ): Promise<void>;
  delete(id: string, options?: ConversationDataSourceOptions): Promise<void>;
  list(options?: ConversationListOptions): Promise<ConversationSummary[] | ConversationListPage>;
  get(
    id: string,
    options?: ConversationDataSourceOptions,
  ): Promise<ConversationDetail>;
}

const unavailableMessage = "Conversation API endpoint is not configured.";

export function createUnavailableConversationDataSource(): ConversationDataSource {
  return {
    list: async () => Promise.reject(new Error(unavailableMessage)),
    get: async () => Promise.reject(new Error(unavailableMessage)),
    delete: async () => Promise.reject(new Error(unavailableMessage)),
  };
}

export function createEmptyConversationDataSource(): ConversationDataSource {
  return {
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
