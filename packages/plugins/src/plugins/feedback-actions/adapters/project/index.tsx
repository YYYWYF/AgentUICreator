// 消息评价的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationCanonicalResponseFeedbackActions } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';

export function ConversationFeedbackActionsPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & Partial<ComponentProps<typeof ConversationCanonicalResponseFeedbackActions>>) {
  return <ConversationCanonicalResponseFeedbackActions {...props} />;
}
