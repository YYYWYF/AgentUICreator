// Agent 名称与头像的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalAgentIdentityPlugin as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
import { agentIdentityConfig } from './config';
import './styles.css';

export function AgentIdentityPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>) {
  return <Implementation {...agentIdentityConfig} {...props} />;
}
