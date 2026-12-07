// 定义会话区域可替换的组件；整段消息、工具卡片和底部区域可分别定制。
'use client';

import { type ConversationTransientMessagesRenderScope } from '../../../../../internal/conversation-transient-messages.js';
import { ToolFallback } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/tool-fallback.aui.js';
import { MessagePrimitive, type ToolCallMessagePartComponent } from '@assistant-ui/react';
import { createContext, type ComponentType, type PropsWithChildren, type ReactNode } from 'react';
import { AssistantMessage } from './assistant-message.js';

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

/**
 * 会话内可按块替换的组件集合：
 * - AssistantMessage / Welcome：替换整块区域；
 * - 其余字段：分别替换思考过程、工具调用、任务组、回复页脚等局部模块。
 * 注：按工具名单独注册的 UI（如 toolkit render / useAssistantDataUI）优先级高于 ToolFallback。
 */
export type ThreadComponents = {
  TransientMessages?: ComponentType<ConversationTransientMessagesRenderScope> | undefined;
  UserEditComposer?: ComponentType | undefined;
  AssistantMessage?: ComponentType | undefined;
  AssistantResponseFooter?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  FollowupSuggestions?: ComponentType | undefined;
  ToolFallback?: ToolCallMessagePartComponent | undefined;
  ThinkingIndicator?: ComponentType<{ reasoningVisible: boolean; timelineVisible: boolean }> | undefined;
  reasoningVisible?: boolean | undefined;
  ToolTimeline?: ComponentType<PropsWithChildren> | undefined;
  ToolGroup?: ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  ReasoningGroup?: ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  TaskGroup?: ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
};

export type ThreadProps = {
  components?: ThreadComponents | undefined;
  autoFocus?: boolean | undefined;
  /** 自定义底部输入框；传 null 表示明确不显示输入框。 */
  composer?: ReactNode | null | undefined;
};

export const EMPTY_COMPONENTS: ThreadComponents = {};

export const ThreadComponentsContext = createContext<ThreadComponents>(EMPTY_COMPONENTS);
