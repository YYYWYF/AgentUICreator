// 插件注册入口：将添加附件的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationAddAttachmentActionPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationAddAttachmentActionPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationAddAttachmentActionPlugin,
};

export default conversationAddAttachmentActionPlugin;
