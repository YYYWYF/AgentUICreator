// 插件注册入口：将Lexical 富文本输入框的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/lexical-composer-input';
import { ConversationLexicalComposerInput } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: [],
  optionalInject: [],
  Component: ConversationLexicalComposerInput,
};
export default definition;
