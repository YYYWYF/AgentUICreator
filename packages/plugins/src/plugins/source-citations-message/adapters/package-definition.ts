// 注册来源引用消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { SourceCitationsMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const sourceCitationsMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  toolkit: { search_sources: { type: 'backend', display: 'standalone', render: SourceCitationsMessagePlugin } },
  Component: () => null,
};
export default sourceCitationsMessagePlugin;
