// 提及菜单的组合入口：复用输入框触发菜单，选项和事件通过 props 传入。
import type { ComponentProps, ReactNode } from 'react';
import { ConversationComposerMentionTrigger } from '../../../../public.js';
export type ConversationMentionTriggerPluginProps = ComponentProps<typeof ConversationComposerMentionTrigger> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
};
// 提及入口：透传选项与事件给统一触发菜单，业务候选项由应用提供。
export function CanonicalConversationMentionTrigger(props: ConversationMentionTriggerPluginProps) {
  return <ConversationComposerMentionTrigger {...props} />;
}
