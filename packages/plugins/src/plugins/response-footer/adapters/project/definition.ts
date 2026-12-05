// 插件注册入口：将回复底部区域的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationResponseFooterPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationResponseFooterPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationResponseFooterPlugin,
};

export default conversationResponseFooterPlugin;
