// 注册网页搜索的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { WebSearchToolUI } from './index';
import manifest from './manifest.json';

export default {
  manifest: parseUIPluginManifest(manifest),
  toolkit: { web_search: { type: 'backend', display: 'standalone', render: WebSearchToolUI } },
  Component: () => null,
} satisfies UIPluginDefinition;
