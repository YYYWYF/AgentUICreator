// Agent 名称与头像的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalAgentIdentityPlugin, type AgentIdentityPluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function AgentIdentityPlugin(props: AgentIdentityPluginProps) {
  return <CanonicalAgentIdentityPlugin {...props} />;
}
