// 思考中提示的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import type { ComponentProps } from 'react';
import { ThinkingIndicator, useLocale, useAuiState } from '../../../../plugin-support.js';
import { thinkingPresentation, type ThinkingPresentationPolicy } from './policy.js';
export interface ConversationThinkingIndicatorProps
  extends ThinkingPresentationPolicy,
    Partial<ComponentProps<typeof ThinkingIndicator>> {}
// “思考中”提示组件：结合 policy.ts 的判定结果渲染状态文案与动画。
export function InternalConversationThinkingIndicator({
  reasoningVisible,
  timelineVisible,
  className,
  ...indicatorProps
}: ConversationThinkingIndicatorProps) {
  const messages = useLocale('thinkingIndicator');
  const parts = useAuiState((s) => s.message.parts);
  const status = useAuiState((s) => s.message.status?.type);
  const tools = useAuiState((s) => s.tools.toolUIs);
  const phase = thinkingPresentation(parts, status, { reasoningVisible, timelineVisible }, tools);
  if (!phase) {
    return null;
  }
  return (
    <ThinkingIndicator
      role='status'
      aria-live='polite'
      label={messages[phase]}
      {...indicatorProps}
      className={['py-1 [&_span]:motion-reduce:animate-none [&_span]:motion-reduce:transition-none', className]
        .filter(Boolean)
        .join(' ')}
    />
  );
}

export { InternalConversationThinkingIndicator as ConversationThinkingIndicator };
