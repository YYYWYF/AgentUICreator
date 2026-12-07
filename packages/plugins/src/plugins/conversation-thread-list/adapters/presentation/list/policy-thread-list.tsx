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
  /** 搜索框开关及可选输入属性；默认显示。 */
  search?: ConversationThreadListSearchOption | undefined;
  /** 归档与取消归档操作默认开启；归档列表需要显式开启。 */
  archive?: ConversationThreadListArchiveOption | undefined;
  /** 重命名菜单开关；默认开启。 */
  rename?: boolean | undefined;
  /** 删除菜单开关；默认开启。 */
  delete?: boolean | undefined;
}

export type ConversationThreadListControlOptions =
  | boolean
  | ConversationThreadListFeatureOptions;

// 解析列表功能开关（搜索框、归档区、重命名/删除菜单），把简写 boolean 展开成明确配置。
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
  /** 功能开关：默认开启搜索与条目菜单，归档区需显式开启；传 false 全部关闭。 */
  options?: ConversationThreadListControlOptions | undefined;
  /** 分页加载方式：manual 点击按钮加载（默认），或滚动到底自动加载。 */
  loadMoreMode?: ThreadListLoadMoreMode | undefined;
  itemProps?: ConversationThreadListItemConfig | undefined;
  components?: { ThreadListItem?: ComponentType } | undefined;
  loadMoreError?: string | undefined;
  isLoading?: boolean | undefined;
}

// 带策略的历史列表：组装顶部搜索框、按日期分组的会话列表、分页加载及可选归档区。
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
