// Agent 状态消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalAgentStatusMessage, type AgentStatusMessageProps } from '@za38.03/agent-ui-plugins';
export function AgentStatusMessagePlugin(props: AgentStatusMessageProps) {
  return <CanonicalAgentStatusMessage {...props} />;
}
