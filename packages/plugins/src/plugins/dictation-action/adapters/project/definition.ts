// 插件注册入口：将语音输入的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ConversationDictationActionPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationDictationActionPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationDictationActionPlugin,
};

export default conversationDictationActionPlugin;
