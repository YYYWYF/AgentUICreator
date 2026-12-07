// 历史会话列表入口：组合搜索、分组、归档与列表操作。
import type { ComponentProps, ReactNode } from 'react';
import { PlusIcon as Plus } from '../../../../plugin-support.js';
import {
  AgentUITooltip,
  AgentUITooltipContent,
  AgentUITooltipTrigger,
  Button,
  ConversationThreadListNew,
  getAgentUIThemeColorScheme,
  useLocale,
  useSidebarNavigation,
  useConversationNavigation,
} from '../../../../public.js';
import { PolicyThreadList, type PolicyThreadListProps } from './PolicyThreadList.js';
// 历史会话列表配置项：搜索、日期分组、分页加载、条目菜单与顶部操作区。
export interface ConversationThreadListPluginProps
  extends Omit<ComponentProps<'aside'>, 'children'>,
    Pick<PolicyThreadListProps, 'options' | 'loadMoreMode' | 'itemProps' | 'components' | 'groupBy' | 'groups' | 'sortCompare'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  /** 列表顶部的自定义操作区（例如“新建会话”按钮）。 */
  headerActions?: ReactNode;
  /** 自定义或包裹默认列表；回调参数 defaultList 是已渲染好的默认列表。 */
  renderList?: (defaultList: ReactNode) => ReactNode;
  snapshot?: {
    activeConversationId?: string | undefined;
    listStatus?: string;
    detailStatus?: string;
    listError?: string | undefined;
    loadMoreError?: string | undefined;
    detailError?: string | undefined;
    detailErrorConversationId?: string | undefined;
  };
  serviceAvailable?: boolean;
  onRefresh?: () => void | Promise<void>;
  theme?: string;
  runStatus?: string;
}
// 历史列表主组件：渲染列表本体，以及列表/详情加载失败时的错误提示和重试按钮。
export function CanonicalConversationThreadList({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  options,
  loadMoreMode,
  itemProps,
  components,
  groupBy,
  groups,
  sortCompare,
  renderList,
  headerActions,
  snapshot = {},
  onRefresh,
  serviceAvailable = false,
  theme = 'light',
  runStatus,
  ...rootProps
}: ConversationThreadListPluginProps) {
  const labels = useLocale('threadList');
  const conversationNavigation = useConversationNavigation();
  const defaultList = (
    <PolicyThreadList
      loadMoreError={snapshot.loadMoreError}
      isLoading={snapshot.listStatus === 'loading'}
      loadMoreMode={loadMoreMode}
      groupBy={groupBy}
      groups={groups}
      sortCompare={sortCompare}
      {...(options === undefined ? {} : { options })}
      {...(itemProps === undefined ? {} : { itemProps })}
      {...(components === undefined ? {} : { components })}
    />
  );

  return (
    <aside
      {...rootProps}
      className={[
        'conversation-thread-list-plugin agent-ui-conversation',
        getAgentUIThemeColorScheme(theme) === 'dark' ? 'dark' : undefined,
        rootProps?.className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-agent-run-status={runStatus}
      data-conversation-list-status={snapshot.listStatus}
      data-conversation-detail-status={snapshot.detailStatus}
      data-theme={theme}
      data-color-scheme={getAgentUIThemeColorScheme(theme)}
      data-ui-plugin='conversation-thread-list'
    >
      {/* 1. 顶部操作区与历史列表主体 */}
      {headerActions && <div className='conversation-thread-list-header-actions'>{headerActions}</div>}
      {renderList ? renderList(defaultList) : defaultList}

      {/* 2. 列表接口加载失败时的错误提示与重试按钮 */}
      {snapshot.listStatus === 'error' ? (
        <div className='conversation-thread-list-error' role='alert'>
          <strong>{labels.loadFailed}</strong>
          {snapshot.listError === undefined ? null : <span>{snapshot.listError}</span>}
          <Button
            disabled={!serviceAvailable}
            onClick={() => {
              void onRefresh?.();
            }}
            size='sm'
            variant='outline'
          >
            {labels.retry}
          </Button>
        </div>
      ) : null}

      {/* 3. 单条历史详情加载失败时的错误提示与重试按钮 */}
      {snapshot.detailStatus === 'error' ? (
        <div className='conversation-thread-list-error' data-slot='agent-ui-thread-detail-error' role='alert'>
          <strong>{labels.historyFailed}</strong>
          {snapshot.detailError === undefined ? null : <span>{snapshot.detailError}</span>}
          <Button
            disabled={!serviceAvailable || snapshot.detailErrorConversationId === undefined}
            onClick={() => {
              const failedConversationId = snapshot.detailErrorConversationId;
              if (failedConversationId === undefined) {
                return;
              }
              if (snapshot.activeConversationId === failedConversationId) {
                void conversationNavigation.reloadCurrentThread();
              } else {
                void conversationNavigation.switchToThread(failedConversationId);
              }
            }}
            size='sm'
            variant='outline'
          >
            {labels.retry}
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

export interface ConversationThreadListRailActionProps {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  enabled?: boolean;
  icon?: ReactNode;
  buttonProps?: Omit<ComponentProps<typeof ConversationThreadListNew>, 'children'>;
  tooltipProps?: Omit<ComponentProps<typeof AgentUITooltip>, 'children'>;
  tooltipContentProps?: Omit<ComponentProps<typeof AgentUITooltipContent>, 'children'>;
}
/**
 * 侧栏收起时的快捷“新建会话”图标按钮。
 * @deprecated 请改用 navigation-menu 插件默认提供的新建会话操作。
 */
export function CanonicalConversationThreadListRailAction({
  enabled = true,
  icon,
  buttonProps,
  tooltipProps,
  tooltipContentProps,
}: ConversationThreadListRailActionProps) {
  const labels = useLocale('threadList');
  const navigate = useSidebarNavigation();
  if (!enabled) {
    return null;
  }
  return (
    <AgentUITooltip {...tooltipProps}>
      <AgentUITooltipTrigger
        render={
          <ConversationThreadListNew
            className='conversation-thread-list-rail-new'
            aria-label={labels.newThread}
            {...buttonProps}
            onClick={(event) => {
              buttonProps?.onClick?.(event);
              if (!event.defaultPrevented) {
                navigate();
              }
            }}
          >
            {icon ?? <Plus aria-hidden='true' />}
          </ConversationThreadListNew>
        }
      />
      <AgentUITooltipContent side='right' {...tooltipContentProps}>
        {labels.newThread}
      </AgentUITooltipContent>
    </AgentUITooltip>
  );
}
