// 插件注册入口：将复制消息的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationCopyActionPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationCopyActionPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationCopyActionPlugin,
};

export default conversationCopyActionPlugin;
