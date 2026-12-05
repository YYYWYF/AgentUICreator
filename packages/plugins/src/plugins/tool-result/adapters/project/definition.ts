// 插件注册入口：将工具结果的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationToolResultPlugin } from './index';
import manifestJson from './manifest.json';
export const toolResultPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationToolResultPlugin,
};
export default toolResultPlugin;
