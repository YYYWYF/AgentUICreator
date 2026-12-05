// 工作台面板操作的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { WorkbenchPanelActionsPlugin as Implementation } from '@za38.03/agent-ui-plugins/workbench-panel-actions';
import type { ComponentProps } from 'react';
export function WorkbenchPanelActionsPlugin(props: ComponentProps<typeof Implementation>) { return <Implementation {...props} />; }
