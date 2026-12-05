// 临时助手消息的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationTransientMessages, type ConversationTransientMessagesProps } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '../../framework/contracts/ui-plugin';
export function TransientAssistantMessagesPlugin({
  afterMessageId = null,
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & Partial<ConversationTransientMessagesProps>) {
  return <ConversationTransientMessages afterMessageId={afterMessageId} {...props} />;
}
