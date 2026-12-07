// 上下文检索消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalContextRetrievalMessage, type ContextRetrievalMessageProps } from '@za38.03/agent-ui-plugins';
import './style.css';

/** 兼容入口；复用统一维护的运行时和展示实现。 */
export function ContextRetrievalMessagePlugin(props: ContextRetrievalMessageProps) {
  return <CanonicalContextRetrievalMessage {...props} />;
}
