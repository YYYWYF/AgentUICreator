// 插件注册入口：将Lexical 消息编辑框的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/lexical-edit-composer';
import { ConversationLexicalEditComposer } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: [],
  optionalInject: [],
  Component: ConversationLexicalEditComposer,
};
export default definition;
