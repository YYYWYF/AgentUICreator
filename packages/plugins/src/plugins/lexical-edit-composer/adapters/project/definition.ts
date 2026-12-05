// 插件注册入口：将Lexical 消息编辑框的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationLexicalEditComposer } from './index';
import manifestJson from './manifest.json';

export const conversationLexicalEditComposerPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationLexicalEditComposer,
};
export default conversationLexicalEditComposerPlugin;
