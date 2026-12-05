// 插件注册入口：将Lexical 富文本输入框的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationLexicalComposerInput } from './index';
import manifestJson from './manifest.json';
export const conversationLexicalComposerInputPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: [],
  Component: ConversationLexicalComposerInput,
} satisfies UIPluginDefinition;
export default conversationLexicalComposerInputPlugin;
