// 生成文件消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalGeneratedFileMessage, type GeneratedFileMessageProps } from '@za38.03/agent-ui-plugins';
/** 原生成文件资源的兼容入口。 */
export function GenerateFileToolUI(props: GeneratedFileMessageProps) {
  return <CanonicalGeneratedFileMessage {...props} />;
}
