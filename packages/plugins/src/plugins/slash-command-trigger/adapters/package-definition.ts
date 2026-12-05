// 插件注册入口：将斜杠命令菜单的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ConversationSlashCommandTrigger } from './index';
import manifestJson from './manifest.json';
export const conversationSlashCommandTriggerPlugin = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [],
  inject: [],
  optionalInject: ['agent-ui.locale', 'conversation.slash-command-source'],
  Component: ConversationSlashCommandTrigger,
} satisfies UIPluginDefinition;
export default conversationSlashCommandTriggerPlugin;
