// 注册会话服务所需服务；setup 创建实例，返回的清理函数在卸载时执行。
import {AGENT_UI_THREAD_BINDING_SERVICE} from "@za38.03/agent-ui-runtime/plugin-api";
import {createConversationService,createConversationThreadBindingFactory} from "@za38.03/agent-ui-plugins/conversation-service";
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import {
  AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE,
  AGENT_UI_CONVERSATION_SERVICE,
  type ConversationDataSource,
} from '../../services/conversations';
import { ConversationServicePlugin } from './index';
import manifestJson from './manifest.json';

export const conversationServicePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  inject: [AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE],
  provides: [AGENT_UI_CONVERSATION_SERVICE,AGENT_UI_THREAD_BINDING_SERVICE],
  setup: ({ services }) => {
    const dataSource = services.get<ConversationDataSource>(AGENT_UI_CONVERSATION_DATA_SOURCE_SERVICE);
    if (dataSource === undefined) {
      throw new Error('Conversation DataSource is unavailable.');
    }
    const service = createConversationService({
      dataSource,
    });
    services.provide(AGENT_UI_CONVERSATION_SERVICE, service);
    services.provide(AGENT_UI_THREAD_BINDING_SERVICE,createConversationThreadBindingFactory(service));
    void service.refresh();
    return () => {
      service.dispose();
    };
  },
  Component: ConversationServicePlugin,
};

export default conversationServicePlugin;
