// 来源引用消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalSourceCitationsMessage, type SourceCitationsMessageProps } from '@za38.03/agent-ui-plugins';
export function SourceCitationsMessagePlugin(props: SourceCitationsMessageProps) {
  return <CanonicalSourceCitationsMessage {...props} />;
}
