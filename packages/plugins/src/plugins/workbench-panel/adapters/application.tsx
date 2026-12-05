// 工作台面板的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { WorkbenchPanelPlugin as Implementation } from '@za38.03/agent-ui-plugins/workbench-panel';
import type { ComponentProps } from 'react';
export function WorkbenchPanelPlugin(props: ComponentProps<typeof Implementation>) { return <Implementation {...props} />; }
