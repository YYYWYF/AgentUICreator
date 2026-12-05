// 插件注册入口：将建议问题的清单、组件和服务依赖交给 Runtime。
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import { ConversationSuggestionsPlugin } from './index';
import manifestJson from './manifest.json';

export const conversationSuggestionsPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  Component: ConversationSuggestionsPlugin,
};

export default conversationSuggestionsPlugin;
