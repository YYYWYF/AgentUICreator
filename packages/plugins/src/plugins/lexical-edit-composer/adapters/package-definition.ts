// 插件注册入口：将Lexical 消息编辑框的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationLexicalEditComposer } from './index';
import manifestJson from './manifest.json';
export const conversationLexicalEditComposerPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: [],
  Component: ConversationLexicalEditComposer,
} satisfies UIPluginDefinition;
export default conversationLexicalEditComposerPlugin;
