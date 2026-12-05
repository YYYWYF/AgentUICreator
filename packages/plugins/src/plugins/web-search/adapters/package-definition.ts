// 注册网页搜索的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { WebSearchPlugin } from './index';
import manifestJson from './manifest.json';
export const webSearchPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { web_search: { type: 'backend', display: 'standalone', render: WebSearchPlugin } },
  Component: () => null,
};
export default webSearchPlugin;
