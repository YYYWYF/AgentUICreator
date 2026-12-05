// Agent 状态消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalAgentStatusMessage, type AgentStatusMessageProps } from '@za38.03/agent-ui-plugins';
/** Compatibility entry; the maintained message implementation has one owner. */
export function MockAgentStatusToolUI(props: AgentStatusMessageProps) {
  return <CanonicalAgentStatusMessage {...props} />;
}
