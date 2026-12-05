// 插件注册入口：将思考中提示的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationThinkingIndicatorPlugin } from './index';
import manifestJson from './manifest.json';
export const conversationThinkingIndicatorPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationThinkingIndicatorPlugin,
};
export default conversationThinkingIndicatorPlugin;
