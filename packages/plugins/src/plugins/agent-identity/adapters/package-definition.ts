// 插件注册入口：将Agent 名称与头像的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { AgentIdentityPlugin } from './index';
import manifestJson from './manifest.json';
export const agentIdentityPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: ['agent-ui.locale'],
  Component: AgentIdentityPlugin,
} satisfies UIPluginDefinition;
export default agentIdentityPlugin;
