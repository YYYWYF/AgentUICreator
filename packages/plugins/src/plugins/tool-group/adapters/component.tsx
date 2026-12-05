// 工具调用分组的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationCanonicalToolGroup, type ConversationCanonicalToolGroupProps } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '../../framework/contracts/ui-plugin';
export function ConversationToolGroupPlugin({
  group,
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & Partial<ConversationCanonicalToolGroupProps>) {
  if (!group) {
    return null;
  }
  return <ConversationCanonicalToolGroup {...props} group={group} />;
}
