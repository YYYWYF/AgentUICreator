// 插件注册入口：将消息评价的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { AGENT_UI_LOCALE_SERVICE } from '@za38.03/agent-ui-runtime/ui/services/agent-ui-locale';
import { ConversationFeedbackActionsPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationFeedbackActionsPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  optionalInject: [AGENT_UI_LOCALE_SERVICE],
  Component: ConversationFeedbackActionsPlugin,
};

export default conversationFeedbackActionsPlugin;
