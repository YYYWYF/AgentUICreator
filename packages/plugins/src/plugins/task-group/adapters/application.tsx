// 任务分组的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { usePluginRenderScope } from '@za38.03/agent-ui-plugins';
import { TaskGroupPlugin as Implementation } from '@za38.03/agent-ui-plugins/task-group';
import type { ComponentProps } from 'react';

export function TaskGroupPlugin(props: ComponentProps<typeof Implementation>) {
  const scope = usePluginRenderScope<Partial<ComponentProps<typeof Implementation>>>();
  if (scope?.kind !== 'conversation.task-group') {
    return null;
  }
  return <Implementation {...scope.value} {...props} />;
}
