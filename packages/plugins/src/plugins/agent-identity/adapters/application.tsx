// Agent 名称与头像的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { AgentIdentityPlugin as Implementation } from '@za38.03/agent-ui-plugins/agent-identity';
import type { ComponentProps } from 'react';

export function AgentIdentityPlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props} />;
}
