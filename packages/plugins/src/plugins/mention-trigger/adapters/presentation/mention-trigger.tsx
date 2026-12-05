// 提及菜单的组合入口：复用输入框触发菜单，选项和事件通过 props 传入。
import type { ComponentProps, ReactNode } from 'react';
import { ConversationComposerMentionTrigger } from '../../../../public.js';
export type ConversationMentionTriggerPluginProps = ComponentProps<typeof ConversationComposerMentionTrigger> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
};
export function CanonicalConversationMentionTrigger(props: ConversationMentionTriggerPluginProps) {
  return <ConversationComposerMentionTrigger {...props} />;
}
