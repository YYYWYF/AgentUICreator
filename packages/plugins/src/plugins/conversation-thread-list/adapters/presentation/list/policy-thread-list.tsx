// 组合带分组、搜索及归档策略的会话列表。
'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import {
  ConversationThreadListRoot,
  ConversationThreadListSearch,
  useLocale,
  type ConversationThreadListEmpty,
  type ConversationThreadListEntry,
  type ConversationThreadListMenu,
  type ConversationThreadListOptions,
} from '../../../../../public.js';
import { ThreadListOptionsContext } from './policy-context.js';
import { PolicyThreadListItems } from './policy-groups.js';
import { ArchivedThreadList } from './archived-threads.js';
import type { ThreadListLoadMoreMode } from './thread-list-pagination.js';
import {
  ThreadListItemOptionsContext,
  resolveThreadItemActions,
  type ConversationThreadListArchiveOption,
  type ConversationThreadListRenameOption,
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
  /** 重命名菜单开关及输入长度限制；默认开启且不限制长度。 */
  rename?: ConversationThreadListRenameOption | undefined;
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

export interface PolicyThreadListProps extends Omit<ComponentProps<typeof ConversationThreadListRoot>, 'children' | 'onSelect'>, ConversationThreadListOptions {
  /** 功能开关：默认开启搜索与条目菜单，归档区需显式开启；传 false 全部关闭。 */
  options?: ConversationThreadListControlOptions | undefined;
  /** 分页加载方式：manual 点击按钮加载（默认），或滚动到底自动加载。 */
  loadMoreMode?: ThreadListLoadMoreMode | undefined;
  /** 自定义单条会话的“更多”操作菜单：接收内置默认菜单项与当前会话信息，返回最终展示的菜单项列表。 */
  menu?: ConversationThreadListMenu | undefined;
  /** 自定义行内标题区域（保留点击切换、运行态图标、行内重命名与操作菜单）。 */
  renderTitle?: ((item: ConversationThreadListEntry, defaultTitle: ReactNode) => ReactNode) | undefined;
  /** 包裹或替换整条会话行；参数依次为当前会话摘要与默认渲染节点。 */
  renderItem?: ((item: ConversationThreadListEntry, defaultNode: ReactNode) => ReactNode) | undefined;
  /** 点击选中某条会话后的回调（默认侧栏自动收起仍会保留）。 */
  onSelect?: ((item: ConversationThreadListEntry) => void) | undefined;
  /** 自定义无会话或搜索无结果时的空状态内容。 */
  empty?: ConversationThreadListEmpty | undefined;
  loadMoreError?: string | undefined;
  isLoading?: boolean | undefined;
}

// 带策略的历史列表：组装顶部搜索框、按日期分组的会话列表、分页加载及可选归档区。
export function PolicyThreadList({
  options,
  loadMoreMode = 'manual',
  menu,
  renderTitle,
  renderItem,
  onSelect,
  empty,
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
      <ThreadListOptionsContext.Provider value={{ onSelect, renderItem, renderTitle, menu }}>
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
            loadMoreMode={loadMoreMode} empty={empty} groupBy={groupBy} groups={groups} sortCompare={sortCompare}>
            {showArchived && (
              <ArchivedThreadList searchQuery={showSearch ? (searchProps?.value ?? search) : ''} sortCompare={sortCompare} />
            )}
          </PolicyThreadListItems>
        </ConversationThreadListRoot>
      </ThreadListOptionsContext.Provider>
    </ThreadListItemOptionsContext.Provider>
  );
}
