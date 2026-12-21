// 组合消息滚动区、空状态和输入框；页面布局从这里调整。
'use client';

import { useTransientMessages } from '../../../../../internal/conversation-transient-messages.js';
import { resolveTransientMessageAnchor } from '../../../../../conversation-transient-message-service.js';
import { QuoteThreadRootContext } from '../../../../../internal/quote-thread-root.js';
import { ThreadFollowupSuggestions } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/follow-up-suggestions.aui.js';
import { cn } from '../../../../../internal/vendor-generated/assistant-ui/lib/utils.js';
import { AuiIf, ThreadPrimitive, useAuiState } from '@assistant-ui/react';
import { useContext, useMemo, useRef, type FC, type ReactNode } from 'react';
import { ThreadWelcome, ThreadHistorySkeleton, ThreadScrollToBottom, ThreadSuggestions } from './thread-empty-state.js';
import { ThreadComponentsContext } from './thread-context.js';
import { isNewChatView, isHistoryLoadingView } from './thread-view-state.js';
import { AssistantMessage } from './assistant-message.js';
import { CanonicalUserEditComposer } from './message-edit-composer.js';
import { CollapseOnFinishContext, TurnCollapseProvider } from './turn-collapse.js';
import { UserMessage } from './user-message.js';

// 会话主布局：组合可滚动消息区、欢迎页/历史骨架屏与底部输入框区域。
export const ThreadRoot: FC<{
  isEmpty: boolean;
  composer: ReactNode | null;
}> = ({ isEmpty, composer }) => {
  const collapseOnFinish = useContext(CollapseOnFinishContext);
  const quoteRootRef = useRef<HTMLDivElement | null>(null);
  const {
    Welcome = ThreadWelcome,
    TransientMessages,
    FollowupSuggestions = ThreadFollowupSuggestions,
  } = useContext(ThreadComponentsContext);
  const transientMessages = useTransientMessages((messages) => messages);
  // 临时消息锚点只需要消息 ID 和顺序，不订阅正文变化，避免流式输出时外层容器反复重渲染。
  const messageIdsKey = useAuiState((s) => JSON.stringify(s.thread.messages.map((message) => message.id)));
  const messageIds = useMemo(() => JSON.parse(messageIdsKey) as string[], [messageIdsKey]);
  // 只在确实有临时消息的位置挂载锚点，避免空容器产生多余间距。
  const transientAnchors = new Set(
    transientMessages.map((message) => resolveTransientMessageAnchor(message, messageIds)),
  );

  const list = (
    <ThreadPrimitive.Messages>
      {({ message }) => (
        <>
          <ThreadMessage />
          {TransientMessages && transientAnchors.has(message.id) && (
            <TransientMessages afterMessageId={message.id} />
          )}
        </>
      )}
    </ThreadPrimitive.Messages>
  );
  return (
    <QuoteThreadRootContext.Provider value={quoteRootRef}>
      <ThreadPrimitive.Root
        ref={quoteRootRef}
        data-empty={isEmpty}
        className={cn(
          'aui-root aui-thread-root bg-background @container flex h-full min-h-0 flex-col overflow-hidden',
          isEmpty && 'justify-center',
        )}
        // 会话内容区最大宽度与输入框默认视觉变量。
        style={{
          ['--thread-max-width' as string]: '44rem',
          ['--composer-bg' as string]: 'var(--color-card)',
          ['--composer-radius' as string]: '1.5rem',
          ['--composer-padding' as string]: '8px',
        }}
      >
        <ThreadPrimitive.ViewportProvider>
          {/* 1. 中间可滚动消息区 */}
          <ThreadPrimitive.Viewport
            turnAnchor='bottom'
            data-slot='aui_thread-viewport'
            className={cn(
              'relative flex min-h-0 flex-col overflow-x-auto overflow-y-auto scroll-smooth',
              isEmpty ? 'flex-initial' : 'flex-1',
            )}
          >
            <div
              data-slot='agent-ui-thread-content'
              className={cn(
                'mx-auto flex w-full max-w-(--thread-max-width) flex-1 flex-col px-4 pt-4',
                isEmpty && 'justify-center',
              )}
            >
              {/* 新会话欢迎页 */}
              <AuiIf condition={(state) => isEmpty && isNewChatView(state)}>
                <Welcome />
              </AuiIf>
              {/* 切换历史会话时显示的加载骨架屏 */}
              <AuiIf condition={isHistoryLoadingView}>
                <ThreadHistorySkeleton />
              </AuiIf>

              {/* 消息列表与轮次间距 */}
              <div
                data-agent-ui-owned=''
                data-slot='aui_message-group'
                data-agent-ui-message-spacing='turn'
                className='mb-14 flex flex-col gap-y-6 empty:hidden'
              >
                {TransientMessages && transientAnchors.has(null) && <TransientMessages afterMessageId={null} />}
                {collapseOnFinish ? <TurnCollapseProvider>{list}</TurnCollapseProvider> : list}
              </div>
            </div>
          </ThreadPrimitive.Viewport>
          {/* 2. 底部固定区（回到底部按钮、追问建议、输入框、初始推荐问题）；
              与上方滚动区上下排布不重叠，因此不使用浮层页脚定位。 */}
          <div
            data-slot='agent-ui-thread-footer'
            className='aui-thread-viewport-footer bg-background relative mx-auto flex w-full max-w-(--thread-max-width) shrink-0 flex-col gap-4 overflow-visible px-4 pb-4 md:pb-6'
          >
            <ThreadScrollToBottom />
            <FollowupSuggestions />
            {composer}
            <AuiIf condition={(s) => isEmpty && isNewChatView(s) && s.composer.isEmpty}>
              <ThreadSuggestions />
            </AuiIf>
          </div>
        </ThreadPrimitive.ViewportProvider>
      </ThreadPrimitive.Root>
    </QuoteThreadRootContext.Provider>
  );
};

// 单条消息分发：根据角色与编辑状态决定渲染“用户消息”、“编辑框”还是“助手消息”。
export const ThreadMessage: FC = () => {
  const {
    AssistantMessage: AssistantMessageComponent = AssistantMessage,
    UserEditComposer = CanonicalUserEditComposer,
  } = useContext(ThreadComponentsContext);
  const role = useAuiState((s) => s.message.role);
  const isEditing = useAuiState((s) => s.message.composer.isEditing);

  if (role === 'system') return null;
  if (isEditing) return <UserEditComposer />;
  if (role === 'user') return <UserMessage />;
  return <AssistantMessageComponent />;
};
