// 注册会话数据源所需服务；setup 创建实例，返回的清理函数在卸载时执行。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/conversation-data-source';
import { createAgentBackendTransport } from '@za38.03/agent-ui-runtime/ui/application/agent-backend-transport';
import { getPreviewAgentEnvironment } from '@za38.03/agent-ui-runtime/ui/application/preview-environment';

import {
  AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE,
  createEmptyConversationDataSource,
  createConversationDataSource,
  resolveConversationDataEndpoint,
} from '../../services/conversations';
import { ConversationDataSourcePlugin } from './index';

// 采用 Vite、Webpack/CRA 和 Rsbuild 共用的构建时约定。
declare const process: { env: { NODE_ENV?: string } };
const development = process.env.NODE_ENV === 'development';

export const conversationDataSourcePlugin: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE],
  setup: implementation.bindSetup(({ services, application }: Parameters<NonNullable<UIPluginDefinition['setup']>>[0]) => {
    const preview = getPreviewAgentEnvironment(development, application?.agentId);
    const endpoint = resolveConversationDataEndpoint({
      configuredEndpoint: preview?.conversationDataEndpointOverride,
    });
    const source =
      endpoint === undefined
        ? createEmptyConversationDataSource()
        : createConversationDataSource({
            endpoint,
            ...(preview ? { connection: { headers: () => ({}), credentials: 'omit' as const } } : {}),
            fetch: createAgentBackendTransport({ development, agentId: application?.agentId }).fetch,
          });
    services.provide(AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE, source);
  }),
  Component: ConversationDataSourcePlugin,
};

export default conversationDataSourcePlugin;
