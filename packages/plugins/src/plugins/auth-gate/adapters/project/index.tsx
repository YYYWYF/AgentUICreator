// 登录入口的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalAuthGatePlugin as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
import { useAuthSession } from '../../services/hooks/useAuthSession';
import './styles.css';

export function LoginScreen({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>) {
  const { session } = useAuthSession();
  const state = useAuthSession(snapshot => snapshot);
  return <Implementation session={session} state={state} {...props} />;
}
