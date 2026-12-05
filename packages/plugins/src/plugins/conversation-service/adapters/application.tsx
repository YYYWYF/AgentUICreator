// 会话服务的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { ConversationServicePlugin as Implementation } from '@za38.03/agent-ui-plugins/conversation-service';
import type { ComponentProps } from 'react';
export function ConversationServicePlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props} />;
}
