// 注册工作台面板所需服务；setup 创建实例，返回的清理函数在卸载时执行。
import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import implementation from '@za38.03/agent-ui-plugins/workbench-panel';
import { WorkbenchPanelPlugin } from './index';
const definition: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: ["agent-ui.workbench-panel"],
  inject: [],
  optionalInject: [],
  setup: context => implementation.setup?.(context),
  Component: WorkbenchPanelPlugin,
};
export default definition;
