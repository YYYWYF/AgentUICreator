// 上下文检索消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalContextRetrievalMessage, type ContextRetrievalMessageProps } from '@za38.03/agent-ui-plugins';
import './style.css';

export function ContextRetrievalMessagePlugin(props: ContextRetrievalMessageProps) {
  return <CanonicalContextRetrievalMessage {...props} />;
}
