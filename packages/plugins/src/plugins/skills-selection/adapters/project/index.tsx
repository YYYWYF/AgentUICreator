// 已选技能的项目入口：在这里调整组件 props 或语义插槽的组合。
import { ConversationSkillsSelection, type ConversationSkillsSelectionPluginProps } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';

export function SkillsSelectionPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: Partial<UIPluginComponentProps> & ConversationSkillsSelectionPluginProps) {
  return <ConversationSkillsSelection {...props} />;
}
