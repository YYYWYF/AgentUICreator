// 斜杠命令菜单的组合入口：复用输入框触发菜单，选项和事件通过 props 传入。
import type { ComponentProps, ReactNode } from 'react';
import { ConversationComposerCommandTrigger } from '../../../../public.js';
export type ConversationSlashCommandTriggerProps = ComponentProps<typeof ConversationComposerCommandTrigger> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
};
export function CanonicalConversationSlashCommandTrigger(props: ConversationSlashCommandTriggerProps) {
  return <ConversationComposerCommandTrigger {...props} />;
}
