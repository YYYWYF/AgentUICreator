// 插件注册入口：将会话界面的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationSurfacePlugin } from './index';
import manifestJson from './manifest.json';
export const conversationSurfacePlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: ['agent-ui.conversations'],
  optionalInject: ['agent-ui.theme', 'agent-ui.locale'],
  Component: ConversationSurfacePlugin,
} satisfies UIPluginDefinition;
export default conversationSurfacePlugin;
