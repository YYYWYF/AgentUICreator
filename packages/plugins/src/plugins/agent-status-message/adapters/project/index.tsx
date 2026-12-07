// Agent 状态消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalAgentStatusMessage, type AgentStatusMessageProps } from '@za38.03/agent-ui-plugins';
/** 兼容入口；消息的实际实现只在统一维护的位置保留一份。 */
export function MockAgentStatusToolUI(props: AgentStatusMessageProps) {
  return <CanonicalAgentStatusMessage {...props} />;
}
