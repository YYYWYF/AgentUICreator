// 插件注册入口：将会话界面的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/conversation-surface';
import { ConversationSurfacePlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: ['agent-ui.conversations'],
  optionalInject: ['agent-ui.theme', 'agent-ui.locale'],
  Component: ConversationSurfacePlugin,
};
export default definition;
