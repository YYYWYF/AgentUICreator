// 组合带分组、搜索及归档策略的会话列表。
'use client';

import { useState, type ComponentProps, type ComponentType } from 'react';
import {
  ConversationThreadListRoot,
  ConversationThreadListSearch,
  useLocale,
  type ConversationThreadListOptions,
} from '../../../../../public.js';
import { ThreadListOptionsContext, type ConversationThreadListItemConfig } from './policy-context.js';
import { PolicyThreadListItems } from './policy-groups.js';
import { ArchivedThreadList } from './archived-threads.js';
import type { ThreadListLoadMoreMode } from './thread-list-pagination.js';
import {
  ThreadListItemOptionsContext,
  resolveThreadItemActions,
  type ConversationThreadListArchiveOption,
  type ResolvedThreadItemActions,
} from './thread-item.js';

export type ConversationThreadListSearchOption =
  | boolean
  | Partial<Omit<ComponentProps<typeof ConversationThreadListSearch>, 'children' | 'defaultValue'>>;

export interface ConversationThreadListFeatureOptions {
  /** Search box visibility and optional input props. Defaults to true. */
  search?: ConversationThreadListSearchOption | undefined;
  /** Archive/unarchive actions default to enabled; the archive section is opt-in. */
  archive?: ConversationThreadListArchiveOption | undefined;
  /** Rename menu action. Defaults to true. */
  rename?: boolean | undefined;
  /** Delete menu action. Defaults to true. */
  delete?: boolean | undefined;
}

export type ConversationThreadListControlOptions =
  | boolean
  | ConversationThreadListFeatureOptions;

function resolveThreadListOptions(options?: ConversationThreadListControlOptions): {
  showSearch: boolean;
  searchProps: Partial<Omit<ComponentProps<typeof ConversationThreadListSearch>, 'children' | 'defaultValue'>> | undefined;
  showArchived: boolean;
  actions: ResolvedThreadItemActions;
} {
  if (options === false) {
    return {
      showSearch: false,
      searchProps: undefined,
      showArchived: false,
      actions: resolveThreadItemActions(false),
    };
  }
  if (options === undefined || options === true) {
    return {
      showSearch: true,
      searchProps: undefined,
      showArchived: false,
      actions: resolveThreadItemActions(true),
    };
  }
  const searchOption = options.search;
  const showSearch = searchOption !== false;
  const searchProps = typeof searchOption === 'object' && searchOption !== null ? searchOption : undefined;
  const archiveOption = options.archive;
  const showArchived = archiveOption === false
    ? false
    : typeof archiveOption === 'object'
      ? archiveOption.list ?? false
      : false;
  return {
    showSearch,
    searchProps,
    showArchived,
    actions: resolveThreadItemActions(options),
  };
}

export interface PolicyThreadListProps extends Omit<ComponentProps<typeof ConversationThreadListRoot>, 'children'>, ConversationThreadListOptions {
  /** Search and item actions default to enabled; the archive section is opt-in. false disables all. */
  options?: ConversationThreadListControlOptions | undefined;
  /** How the next history page is requested. Defaults to manual button clicks. */
  loadMoreMode?: ThreadListLoadMoreMode | undefined;
  itemProps?: ConversationThreadListItemConfig | undefined;
  components?: { ThreadListItem?: ComponentType } | undefined;
  loadMoreError?: string | undefined;
  isLoading?: boolean | undefined;
}

export function PolicyThreadList({
  options,
  loadMoreMode = 'manual',
  itemProps,
  components,
  loadMoreError,
  isLoading,
  groupBy,
  groups,
  sortCompare,
  ...elementProps
}: PolicyThreadListProps) {
  const messages = useLocale('threadList');
  const [search, setSearch] = useState('');
  const { showSearch, searchProps, showArchived, actions } = resolveThreadListOptions(options);

  return (
    <ThreadListItemOptionsContext.Provider value={actions}>
      <ThreadListOptionsContext.Provider value={{ itemProps, components }}>
        <ConversationThreadListRoot {...elementProps}>
          {showSearch && (
            <ConversationThreadListSearch
              placeholder={messages.search}
              aria-label={messages.search}
              {...searchProps}
              value={searchProps?.value ?? search}
              onValueChange={(value) => {
                setSearch(value);
                searchProps?.onValueChange?.(value);
              }}
            />
          )}
          <PolicyThreadListItems searchQuery={showSearch ? (searchProps?.value ?? search) : ''} loadMoreError={loadMoreError} isLoading={isLoading}
            loadMoreMode={loadMoreMode} groupBy={groupBy} groups={groups} sortCompare={sortCompare}>
            {showArchived && (
              <ArchivedThreadList searchQuery={showSearch ? (searchProps?.value ?? search) : ''} sortCompare={sortCompare} />
            )}
          </PolicyThreadListItems>
        </ConversationThreadListRoot>
      </ThreadListOptionsContext.Provider>
    </ThreadListItemOptionsContext.Provider>
  );
}
