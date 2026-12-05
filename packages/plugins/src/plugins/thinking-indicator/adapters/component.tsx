// 思考中提示的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationThinkingIndicator } from '@za38.03/agent-ui-plugins';
import type { ComponentProps } from 'react';
import type { UIPluginComponentProps } from '../../framework/contracts/ui-plugin';
export function ConversationThinkingIndicatorPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  reasoningVisible = false,
  timelineVisible = false,
  ...props
}: UIPluginComponentProps & Partial<ComponentProps<typeof ConversationThinkingIndicator>>) {
  return (
    <ConversationThinkingIndicator reasoningVisible={reasoningVisible} timelineVisible={timelineVisible} {...props} />
  );
}
