// 工作台面板的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { WorkbenchPanel, usePluginService, type WorkbenchPanelProps, type WorkbenchPanelService, WORKBENCH_PANEL_SERVICE } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function WorkbenchPanelPlugin(props: WorkbenchPanelProps) {
  const service = usePluginService<WorkbenchPanelService>(WORKBENCH_PANEL_SERVICE);
  return <WorkbenchPanel service={service} {...props} />;
}
