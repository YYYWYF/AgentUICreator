// 将列表项配置传给子组件，并根据会话数据控制条目渲染、菜单和导航回调。
'use client';

import { useAuiState } from '@assistant-ui/react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  ConversationThreadListItem,
  useSidebarNavigation,
  type ConversationThreadListEntry,
  type ConversationThreadListMenu,
} from '../../../../../public.js';

export const ThreadListOptionsContext = /* @__PURE__ */ createContext<{
  onSelect?: ((item: ConversationThreadListEntry) => void) | undefined;
  renderItem?: ((item: ConversationThreadListEntry, defaultNode: ReactNode) => ReactNode) | undefined;
  renderTitle?: ((item: ConversationThreadListEntry, defaultTitle: ReactNode) => ReactNode) | undefined;
  menu?: ConversationThreadListMenu | undefined;
}>({});

export function PolicyThreadListItem() {
  const onNavigate = useSidebarNavigation();
  const { onSelect, renderItem, renderTitle, menu } = useContext(ThreadListOptionsContext);
  const id = useAuiState((s) => s.threadListItem.id);
  const title = useAuiState((s) => s.threadListItem.title);
  const status = useAuiState((s) => s.threadListItem.status);
  const lastMessageAt = useAuiState((s) => s.threadListItem.lastMessageAt);
  const custom = useAuiState((s) => s.threadListItem.custom);
  const isActive = useAuiState((s) => s.threads.mainThreadId === s.threadListItem.id);
  const isRunning = useAuiState((s) => s.threadListItem.isRunning);
  const entry = useMemo<ConversationThreadListEntry>(() => ({
    id,
    title,
    status,
    lastMessageAt,
    custom,
    isActive,
    isRunning,
  }), [id, title, status, lastMessageAt, custom, isActive, isRunning]);
  const disabled = custom?.agentUiDisabled === true;

  const defaultNode = (
    <div className='contents' aria-disabled={disabled || undefined} inert={disabled || undefined}>
      <ConversationThreadListItem
        onNavigate={() => {
          onNavigate();
          onSelect?.(entry);
        }}
        renderTitle={renderTitle}
        menu={menu}
      />
    </div>
  );

  return renderItem ? <>{renderItem(entry, defaultNode)}</> : defaultNode;
}
