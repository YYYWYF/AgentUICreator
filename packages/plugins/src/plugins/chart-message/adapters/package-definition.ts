// 注册图表消息的工具或消息渲染器；根组件返回 null，避免重复显示。
import { defineDataMessageUI } from '@za38.03/agent-ui-plugins';
import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { ChartMessagePlugin } from './index';
import manifestJson from './manifest.json';
export const chartMessagePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  dataMessageUIs: [defineDataMessageUI<unknown>({ name: 'chart', render: ChartMessagePlugin })],
  Component: () => null,
};
export default chartMessagePlugin;
