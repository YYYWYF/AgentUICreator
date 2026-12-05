// 插件注册入口：将消息引用的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationQuotePlugin } from './index';
import manifestJson from './manifest.json';
const AGENT_UI_LOCALE_SERVICE = 'agent-ui.locale';
export const conversationQuotePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  optionalInject: [AGENT_UI_LOCALE_SERVICE],
  Component: ConversationQuotePlugin,
};
export default conversationQuotePlugin;
