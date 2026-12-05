// 添加附件的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationComposerAddAttachment } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
export function ConversationAddAttachmentActionPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & ComponentProps<typeof ConversationComposerAddAttachment>) {
  return <ConversationComposerAddAttachment {...props} />;
}
