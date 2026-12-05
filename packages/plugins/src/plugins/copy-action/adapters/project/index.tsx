// 复制消息的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationCanonicalResponseCopyAction } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';

export function ConversationCopyActionPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & ComponentProps<typeof ConversationCanonicalResponseCopyAction>) {
  return <ConversationCanonicalResponseCopyAction {...props} />;
}
