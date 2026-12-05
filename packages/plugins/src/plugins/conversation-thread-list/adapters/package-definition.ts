// 插件注册入口：将历史会话列表的清单、组件和服务依赖交给 Runtime。
import { type UIPluginDefinition, parseUIPluginManifest } from '../../framework/contracts/ui-plugin';

import { ConversationThreadListPlugin } from './index';
import manifestJson from './manifest.json';
const AGENT_UI_LOCALE_SERVICE = 'agent-ui.locale';
const AGENT_UI_THEME_SERVICE = 'agent-ui.theme';
const AGENT_UI_CONVERSATION_SERVICE = 'agent-ui.conversations';

export const conversationThreadListPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  inject: [AGENT_UI_CONVERSATION_SERVICE],
  optionalInject: [AGENT_UI_THEME_SERVICE, AGENT_UI_LOCALE_SERVICE, 'agent-ui.stack-navigation'],
  Component: ConversationThreadListPlugin,
};

export default conversationThreadListPlugin;

export { ConversationThreadListRailAction } from './index';
