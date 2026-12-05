// 插件注册入口：将工作台面板操作的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { WorkbenchPanelActionsPlugin } from './index';
import manifest from './manifest.json';
export const workbenchPanelActionsPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  provides: [],
  inject: ["agent-ui.workbench-panel"],
  optionalInject: [],
  Component: WorkbenchPanelActionsPlugin,
};
export default workbenchPanelActionsPlugin;
export type { WorkbenchPanelActionsProps } from '@za38.03/agent-ui-plugins';
