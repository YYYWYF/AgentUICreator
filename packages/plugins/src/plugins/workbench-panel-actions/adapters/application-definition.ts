// 插件注册入口：将工作台面板操作的清单、组件和服务依赖交给 Runtime。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import implementation from '@za38.03/agent-ui-plugins/workbench-panel-actions';
import { WorkbenchPanelActionsPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [],
  inject: ["agent-ui.workbench-panel"],
  optionalInject: [],
  Component: WorkbenchPanelActionsPlugin,
};
export default definition;
