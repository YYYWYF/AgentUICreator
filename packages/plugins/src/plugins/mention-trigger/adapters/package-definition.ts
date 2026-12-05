// 插件注册入口：将提及菜单的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationMentionTrigger } from './index';
import manifestJson from './manifest.json';
export const conversationMentionTriggerPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: ['agent-ui.locale', 'conversation.mention-source'],
  Component: ConversationMentionTrigger,
} satisfies UIPluginDefinition;
export default conversationMentionTriggerPlugin;
