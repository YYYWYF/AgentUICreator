// 插件注册入口：将消息输入框的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/composer';
import { ConversationComposerPlugin } from './index';

const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  optionalInject: ['agent-ui.locale'],
  Component: ConversationComposerPlugin,
};
export default definition;
