// 工具时间线的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationToolTimeline } from '@za38.03/agent-ui-plugins';
import type { ComponentProps } from 'react';
import type { UIPluginComponentProps } from '../../framework/contracts/ui-plugin';
export function ConversationToolTimelinePlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & Partial<ComponentProps<typeof ConversationToolTimeline>>) {
  return <ConversationToolTimeline {...props} />;
}
