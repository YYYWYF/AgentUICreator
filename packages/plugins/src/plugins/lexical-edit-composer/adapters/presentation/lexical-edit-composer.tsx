// Lexical 消息编辑框的适配入口：透传原生输入与组合输入属性，复用统一会话状态。
import { ConversationUserEditLexicalComposer } from '@za38.03/agent-ui-plugins/lexical';
import type { ComponentProps, ReactNode } from 'react';
export type ConversationLexicalEditComposerProps = ComponentProps<typeof ConversationUserEditLexicalComposer> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
};
export function CanonicalConversationLexicalEditComposer({
  renderSlot: _,
  renderScopedSlot: __,
  ...props
}: ConversationLexicalEditComposerProps) {
  return <ConversationUserEditLexicalComposer {...props} />;
}
