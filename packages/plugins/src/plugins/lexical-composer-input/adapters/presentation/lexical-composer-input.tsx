// Lexical 富文本输入框的适配入口：透传原生输入与组合输入属性，复用统一会话状态。
import { ConversationComposerLexicalInput } from '@za38.03/agent-ui-plugins/lexical';
import type { ComponentProps, ReactNode } from 'react';
export type ConversationLexicalComposerInputProps = ComponentProps<typeof ConversationComposerLexicalInput> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
};
// 富文本输入入口：透传公开输入属性，复用当前会话与组合输入处理。
export function CanonicalConversationLexicalComposerInput({
  renderSlot: _,
  renderScopedSlot: __,
  ...props
}: ConversationLexicalComposerInputProps) {
  return <ConversationComposerLexicalInput {...props} />;
}
