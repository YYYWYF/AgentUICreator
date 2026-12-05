// 会话命令来源的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalConversationCommandSourcePlugin as Implementation } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
export function ConversationCommandSourcePlugin(
  props: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>,
) {
  return <Implementation {...props} />;
}
