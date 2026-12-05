// 将列表项配置传给子组件，并根据会话数据控制条目是否可用。
'use client';

import { createContext, useContext, type ComponentType } from 'react';
import {
  ConversationThreadListItem,
  useSidebarNavigation,
  useConversation,
} from '../../../../../public.js';

export interface ConversationThreadListItemConfig {
  onNavigate?: (() => void) | undefined;
}

export const ThreadListOptionsContext = /* @__PURE__ */ createContext<{
  itemProps?: ConversationThreadListItemConfig | undefined;
  components?: { ThreadListItem?: ComponentType } | undefined;
}>({});

export function PolicyThreadListItem() {
  const onNavigate = useSidebarNavigation();
  const { itemProps } = useContext(ThreadListOptionsContext);
  const disabledByConversation = useConversation((s) => s.threadListItem.custom?.agentUiDisabled === true);
  const disabled = disabledByConversation;

  return (
    <div className='contents' aria-disabled={disabled || undefined} inert={disabled || undefined}>
      <ConversationThreadListItem onNavigate={itemProps?.onNavigate ?? onNavigate} />
    </div>
  );
}
