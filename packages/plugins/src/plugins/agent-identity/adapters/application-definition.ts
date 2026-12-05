// 插件注册入口：将Agent 名称与头像的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/agent-identity';
import { AgentIdentityPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: [],
  optionalInject: ['agent-ui.locale'],
  Component: AgentIdentityPlugin,
};
export default definition;
