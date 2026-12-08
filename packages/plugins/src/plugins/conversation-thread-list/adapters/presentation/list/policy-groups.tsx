// 根据分组与排序设置组织历史会话，保留每条会话的原始身份。
'use client';

import { useCallback, useRef, useState, type FC, type ReactNode } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ConversationIf,
  ConversationThreadListItemByIndex,
  Skeleton,
  useLocale,
  useConversationThreadListGroups,
  type ConversationThreadListEmpty,
  type ConversationThreadListOptions,
} from '../../../../../public.js';
import { PolicyThreadListItem } from './policy-context.js';
import { ThreadListPagination, type ThreadListLoadMoreMode, type ThreadListScrollGuard } from './thread-list-pagination.js';

export const PolicyThreadListSkeleton: FC = () => {
  const messages = useLocale('threadList');
  return (
    <div className='flex flex-col gap-0.5'>
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          role='status'
          aria-label={messages.loading}
          data-slot='aui_thread-list-skeleton-wrapper'
          className='flex h-8 items-center px-2.5'
        >
          <Skeleton data-slot='aui_thread-list-skeleton' className='h-3.5 w-full' />
        </div>
      ))}
    </div>
  );
};

export const PolicyThreadListItemGroups: FC<{
  searchQuery?: string;
  onGroupToggle?: (() => void) | undefined;
  empty?: ConversationThreadListEmpty | undefined;
} & ConversationThreadListOptions> = ({ searchQuery = '', onGroupToggle, empty, ...options }) => {
  const messages = useLocale('threadList');
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const { threadIds, filteredIndices, groups } = useConversationThreadListGroups(searchQuery, options);

  if (filteredIndices.length === 0) {
    const isSearching = searchQuery.trim().length > 0;
    return (
      <div data-slot='aui_thread-list-empty' data-empty-list={threadIds.length === 0 || undefined} className='text-muted-foreground px-2.5 py-4 text-sm'>
        {empty !== undefined ? (
          typeof empty === 'function' ? empty({ isSearching }) : empty
        ) : threadIds.length === 0 ? (
          <span data-slot='aui_thread-list-empty-title'>{messages.noConversations}</span>
        ) : messages.empty}
      </div>
    );
  }

  if (!groups) {
    return filteredIndices.map((index) => (
      <ConversationThreadListItemByIndex
        key={threadIds[index]}
        index={index}
        components={{ ThreadListItem: PolicyThreadListItem }}
      />
    ));
  }

  return groups.map((group) => (
    <Collapsible key={group.id} data-slot='aui_thread-list-group' data-group-id={group.id}
      open={!collapsedGroups.has(group.id)} onOpenChange={(open) => {
        onGroupToggle?.();
        setCollapsedGroups(current => {
          const next = new Set(current);
          if (open) next.delete(group.id);
          else next.add(group.id);
          return next;
        });
      }}>
      <CollapsibleTrigger
        data-slot='aui_thread-list-group-label'
        className='text-muted-foreground px-2.5 pt-3 pb-1 text-xs font-medium'
      >
        <span>{group.label}</span>
        <ChevronDownIcon aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent data-slot='aui_thread-list-group-content'>
        {group.indices.map((index) => (
          <ConversationThreadListItemByIndex
            key={threadIds[index]}
            index={index}
            components={{ ThreadListItem: PolicyThreadListItem }}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  ));
};

export const PolicyThreadListItems: FC<{
  searchQuery?: string;
  loadMoreError?: string | undefined;
  isLoading?: boolean | undefined;
  loadMoreMode?: ThreadListLoadMoreMode | undefined;
  empty?: ConversationThreadListEmpty | undefined;
  children?: ReactNode;
} & ConversationThreadListOptions> = ({ searchQuery = '', loadMoreError, isLoading = false, loadMoreMode = 'manual', empty, children, ...options }) => {
  const scrollRoot = useRef<HTMLDivElement>(null);
  const scrollGuard = useRef<ThreadListScrollGuard>({ paused: false, readyForScroll: false, scrollTop: 0 });
  const onGroupToggle = useCallback(() => {
    scrollGuard.current.paused = true;
    scrollGuard.current.readyForScroll = false;
    scrollGuard.current.scrollTop = scrollRoot.current?.scrollTop ?? 0;
  }, []);
  return (
    <div ref={scrollRoot} data-slot='aui_thread-list-items' className='flex flex-col gap-0.5'>
      <ConversationIf condition={(s) => isLoading || s.threads.isLoading}>
        <PolicyThreadListSkeleton />
      </ConversationIf>
      <ConversationIf condition={(s) => !isLoading && !s.threads.isLoading}>
        <PolicyThreadListItemGroups searchQuery={searchQuery} onGroupToggle={onGroupToggle} empty={empty} {...options} />
      </ConversationIf>
      {children}
      <ThreadListPagination error={loadMoreError} mode={loadMoreMode} scrollRoot={scrollRoot} scrollGuard={scrollGuard} />
    </div>
  );
};
