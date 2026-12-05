// 插件注册入口：将Lexical 富文本输入框的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationLexicalComposerInput } from './index';
import manifestJson from './manifest.json';

export const conversationLexicalComposerInputPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationLexicalComposerInput,
};
export default conversationLexicalComposerInputPlugin;
