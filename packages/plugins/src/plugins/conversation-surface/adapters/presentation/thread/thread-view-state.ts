// 区分新会话与历史加载状态，让欢迎界面、占位和输入框布局正确切换。
'use client';

import { type AssistantState } from '@assistant-ui/react';

// 首次启动加载时先按“新会话”展示（输入框居中）；切换历史会话后再按底部固定布局展示。
export const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 && (!s.thread.isLoading || s.threads.isLoading);

// 切换到某条历史会话且记录还在拉取时，显示加载骨架屏而不是新会话欢迎页。
export const isHistoryLoadingView = (s: AssistantState) =>
  s.thread.messages.length === 0 && s.thread.isLoading && !s.thread.isDisabled && !s.threads.isLoading;
