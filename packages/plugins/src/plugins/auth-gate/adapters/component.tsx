// 登录入口的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalAuthGatePlugin, type AuthGatePluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function AuthGatePlugin(props: AuthGatePluginProps) {
  return <CanonicalAuthGatePlugin {...props} />;
}

export type { AuthSessionService, AuthSessionSnapshot } from './adapters/auth-contract';
