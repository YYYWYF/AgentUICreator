// 组合助手消息的正文、状态和操作区，按消息分组选择对应组件。
'use client';

import { useLocale } from '../../../../../locale.js';
import { QuoteSelectableText } from '../../../../../internal/quote-selectable-text.js';
import { Sources } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/sources.aui.js';
import { File } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/file.js';
import { Image } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/image.js';
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/reasoning.aui.js';
import { ToolFallback } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/tool-fallback.aui.js';
import { MessagePrimitive, useAuiState } from '@assistant-ui/react';
import { useContext, type FC } from 'react';
import { artifactToolUI, projectToolTimeline } from '../../../../../internal/tool-timeline-projection.js';
import { resolveConversationTurnGroup } from '../../../../../internal/conversation-turn.js';
import { ThreadComponentsContext } from './thread-context.js';
import { taskAwareGroupBy, messageGroupBy, ToolGroupHost } from './assistant-message-groups.js';
import { MessageError } from './message-error.js';
import { AssistantResponseFooterHost } from './response-footer-host.js';
import { TurnPart, useTurnPresentation } from './turn-collapse.js';
import { AssistantMessageIdentity } from '../message-identity.js';

// 助手消息布局：依次组合助手头像名称、思考/正文/任务/工具调用内容与底部回复操作栏。
export const AssistantMessage: FC = () => {
  const localeMessages = useLocale();
  const { enabled, collapsed, trigger } = useTurnPresentation();
  const leaf = (content: React.ReactNode) => enabled
    ? <TurnPart hidden={collapsed?.hiddenParts}>{content}</TurnPart>
    : content;
  const {
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ToolTimeline,
    ThinkingIndicator,
    reasoningVisible = true,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
    AssistantResponseFooter,
  } = useContext(ThreadComponentsContext);
  const AssistantResponseFooterComponent = AssistantResponseFooter;
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const labels = localeMessages.conversation;
  // 用户主动停止生成且消息还没有任何内容时，仅在界面上补一句提示（不影响真实消息记录）。
  const showCancelledEmptyFallback = useAuiState(
    (s) =>
      s.message.status?.type === 'incomplete' &&
      s.message.status.reason === 'cancelled' &&
      s.message.content.length === 0,
  );
  const parts = useAuiState((s) => s.message.parts);
  const continuesTurn = useAuiState((s) => {
    const message = s.thread.messages[s.message.index];
    const turn = resolveConversationTurnGroup(s.thread.messages, message?.id ?? '');
    return turn !== null && turn.headAssistantMessageId !== message?.id;
  });
  const toolUIs = useAuiState((s) => s.tools.toolUIs);
  const timeline = projectToolTimeline(parts, toolUIs);
  // 消息分组规则：决定思考过程、任务卡片和工具调用如何归组显示。
  const baseGroupBy = TaskGroupComponent ? taskAwareGroupBy : messageGroupBy;
  const groupBy = ToolTimeline
    ? (part: Parameters<typeof messageGroupBy>[0], context?: Parameters<typeof messageGroupBy>[1]) => {
        const path = baseGroupBy(part, context);
        // 任务卡片自带子对话和待处理操作，不能被工具时间线降级成普通工具卡片。
        if (path.includes('group-task')) return path;
        // 纳入时间线汇总或需要用户确认的受保护工具，按时间顺序独立展示，不要折叠进工具组。
        if (
          part.type === 'tool-call' &&
          timeline.calls.some((call) => call.toolCallId === part.toolCallId && (call.summarized || call.protected))
        )
          return [];
        return path;
      }
    : baseGroupBy;

  return (
    <MessagePrimitive.Root
      data-slot='aui_assistant-message-root'
      data-role='assistant'
      hidden={collapsed?.hideBody && !trigger && !collapsed.tail}
      data-assistant-turn-continuation={continuesTurn ? 'true' : undefined}
      data-aui-quote-selectable='false'
      className='fade-in slide-in-from-bottom-1 animate-in relative duration-150'
    >
      {/* 1. 助手头像与名称 */}
      {trigger}
      <AssistantMessageIdentity visible={collapsed?.showIdentity} />
      {/* 2. 消息主体：包含思考过程、正文、工具调用、文件/图片与错误提示 */}
      <div
        data-agent-ui-owned=''
        data-slot='aui_assistant-message-content'
        hidden={collapsed?.hideBody}
        className='text-foreground px-2 leading-relaxed wrap-break-word'
      >
        {showCancelledEmptyFallback ? (
          /* 生成被取消且尚无内容时的兜底提示 */
          <div data-agent-ui-owned='' data-slot='aui_assistant-message-cancelled' className='text-muted-foreground'>
            {labels.generationStopped}
          </div>
        ) : (
          <div data-agent-ui-owned='' data-slot='aui_assistant-message-parts'>
            {/* 等待回复时的“思考中”提示 */}
            {ThinkingIndicator ? (
              <ThinkingIndicator reasoningVisible={reasoningVisible} timelineVisible={!!ToolTimeline} />
            ) : null}
            {/* 按消息片段类型分发渲染（思考过程、正文、工具调用、来源、图片与文件等） */}
            <MessagePrimitive.GroupedParts groupBy={groupBy}>
              {({ part, children }) => {
                switch (part.type) {
                  case 'group-chainOfThought':
                    return (
                      <div
                        data-agent-ui-owned=''
                        data-slot='aui_chain-of-thought'
                        style={collapsed && part.indices.every(index => collapsed.hiddenParts.has(index))
                          ? { display: 'none' } : undefined}
                      >
                        {children}
                      </div>
                    );
                  case 'group-task':
                    return TaskGroupComponent ? (
                      <TaskGroupComponent group={part}>{children}</TaskGroupComponent>
                    ) : (
                      children
                    );
                  case 'group-tool':
                    return (
                      <ToolGroupHost group={part} Component={ToolGroup}>
                        {children}
                      </ToolGroupHost>
                    );
                  case 'group-reasoning': {
                    if (!part.indices.some((index) => parts[index]?.type === 'reasoning' && parts[index].text.trim()))
                      return null;
                    if (ThinkingIndicator && !reasoningVisible) return null;
                    const running = part.status.type === 'running';
                    const reasoning = ReasoningGroup ? (
                      <ReasoningGroup group={part}>{children}</ReasoningGroup>
                    ) : (
                      <ReasoningRoot className='mb-0' streaming={running}>
                        <ReasoningTrigger active={running} />
                        <ReasoningContent aria-busy={running}>
                          <ReasoningText>{children}</ReasoningText>
                        </ReasoningContent>
                      </ReasoningRoot>
                    );
                    return enabled ? (
                      <div hidden={!!collapsed} style={{ display: collapsed ? 'none' : 'contents' }}>
                        {reasoning}
                      </div>
                    ) : reasoning;
                  }
                  case 'text':
                    return part.text.trim() ? leaf(<QuoteSelectableText />) : null;
                  case 'reasoning':
                    if (!part.text.trim() || (ThinkingIndicator && !reasoningVisible)) return null;
                    return <Reasoning {...part} />;
                  case 'tool-call': {
                    const ArtifactView = artifactToolUI(part, toolUIs)?.render;
                    if (ArtifactView) return <ArtifactView {...part} />;
                    const call = timeline.calls.find((call) => call.toolCallId === part.toolCallId);
                    if (ToolTimeline && call?.summarized) {
                      const anchor = call.toolCallId === timeline.anchorId;
                      return leaf(
                        <>
                          {anchor ? (
                            <ToolTimeline>
                              {timeline.detailIndices.map((index) => (
                                <MessagePrimitive.PartByIndex
                                  key={parts[index]?.type === 'tool-call' ? parts[index].toolCallId : index}
                                  index={index}
                                  components={{ tools: { Fallback: ToolFallbackComponent } }}
                                />
                              ))}
                            </ToolTimeline>
                          ) : null}
                          {call.protected ? (part.toolUI ?? <ToolFallbackComponent {...part} />) : null}
                        </>
                      );
                    }
                    return leaf(part.toolUI ?? <ToolFallbackComponent {...part} />);
                  }
                  case 'source':
                    return <Sources {...part} />;
                  case 'data':
                    return leaf(part.dataRendererUI);
                  case 'file':
                    return (
                      <div data-agent-ui-owned='' data-slot='aui_assistant-message-file' className='py-1'>
                        <File {...part} />
                      </div>
                    );
                  case 'image':
                    return (
                      <div data-agent-ui-owned='' data-slot='aui_assistant-message-image' className='py-1'>
                        <Image {...part} />
                      </div>
                    );
                  case 'indicator':
                    if (ThinkingIndicator) return null;
                    return (
                      <span
                        data-agent-ui-owned=''
                        data-slot='aui_assistant-message-indicator'
                        className='animate-pulse font-sans'
                        aria-label={localeMessages.conversation.working}
                      >
                        {'●'}
                      </span>
                    );
                  default:
                    return null;
                }
              }}
            </MessagePrimitive.GroupedParts>
          </div>
        )}
        <MessageError />
      </div>

      {/* 3. 回复底部操作栏（复制、重试、评价等；生成完成后显示在最后一条助手消息下） */}
      {!isRunning ? <AssistantResponseFooterHost FooterComponent={AssistantResponseFooterComponent} /> : null}
    </MessagePrimitive.Root>
  );
};
