// 生成文件消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalGeneratedFileMessage, type GeneratedFileMessageProps } from '@za38.03/agent-ui-plugins';
export function GeneratedFileMessagePlugin(props: GeneratedFileMessageProps) {
  return <CanonicalGeneratedFileMessage {...props} />;
}
