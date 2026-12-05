// Agent 计划消息的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalAgentPlanMessage, type AgentPlanMessageProps } from '@za38.03/agent-ui-plugins';
export function AgentPlanMessagePlugin(props: AgentPlanMessageProps) {
  return <CanonicalAgentPlanMessage {...props} />;
}
