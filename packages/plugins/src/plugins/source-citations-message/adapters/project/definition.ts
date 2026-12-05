// 注册来源引用消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { type UIPluginDefinition, parseUIPluginManifest } from '@za38.03/agent-ui-plugins/contracts';

import { SearchSourcesToolUI } from './index';
import manifestJson from './manifest.json';

const plugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { search_sources: { type: 'backend', display: 'standalone', render: SearchSourcesToolUI } },
  Component: () => null,
};
export default plugin;
