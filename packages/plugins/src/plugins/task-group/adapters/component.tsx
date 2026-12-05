// 任务分组的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalTaskGroupPlugin, type TaskGroupPluginProps } from '@za38.03/agent-ui-plugins';
export function TaskGroupPlugin(props: TaskGroupPluginProps) {
  return <CanonicalTaskGroupPlugin {...props} />;
}
