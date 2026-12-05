// 工具结果的项目入口：在这里调整组件 props 或语义插槽的组合。
import {
  ConversationToolResult,
  type ConversationToolResultProps,
  type ToolCardPresentationProps,
  type ToolResultContentProps,
} from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '../../framework/contracts/ui-plugin';
export function ConversationToolResultPlugin({
  tool,
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  ...props
}: UIPluginComponentProps & {
  tool?: ConversationToolResultProps;
  resultOnly?: boolean;
} & ToolCardPresentationProps &
  Omit<ToolResultContentProps, 'result'>) {
  return tool ? <ConversationToolResult {...tool} {...props} /> : null;
}
