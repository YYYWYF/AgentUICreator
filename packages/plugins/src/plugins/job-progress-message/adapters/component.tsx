// 任务进度消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalJobProgressMessage, type JobProgressMessageProps } from '@za38.03/agent-ui-plugins';
export function JobProgressMessagePlugin(props: JobProgressMessageProps) {
  return <CanonicalJobProgressMessage {...props} />;
}
