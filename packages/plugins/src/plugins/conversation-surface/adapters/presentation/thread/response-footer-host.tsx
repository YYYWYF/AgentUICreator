// 把回复底部内容挂到一次完整回复的末尾，避免每段消息重复展示。
'use client';

import { cn } from '../../../../../internal/vendor-generated/assistant-ui/lib/utils.js';
import { useAuiState } from '@assistant-ui/react';
import { type ComponentType, type FC } from 'react';
import { resolveConversationTurnGroup } from '../../../../../internal/conversation-turn.js';
import { AssistantResponseRuntimeProvider } from '../../../../../internal/assistant-response-runtime.js';

export const AssistantResponseFooterHost: FC<{
  FooterComponent?: ComponentType | undefined;
}> = ({ FooterComponent }) => {
  const messages = useAuiState((s) => s.thread.messages);
  const messageIndex = useAuiState((s) => s.message.index);
  const turn = resolveConversationTurnGroup(messages, messages[messageIndex]?.id ?? '');
  if (!FooterComponent || !turn || turn.tailAssistantMessageId !== messages[messageIndex]?.id) return null;

  // 保持底部操作栏在正常文档流中占位，避免自定义页脚高度变化时与下一条消息重叠。
  return (
    <AssistantResponseRuntimeProvider key={turn.turnId} group={turn}>
      <div
        data-agent-ui-owned=''
        data-slot='aui_assistant-response-footer'
        className={cn('ms-2 flex items-center', 'min-h-7.5 pt-1.5')}
      >
        <FooterComponent />
      </div>
    </AssistantResponseRuntimeProvider>
  );
};
