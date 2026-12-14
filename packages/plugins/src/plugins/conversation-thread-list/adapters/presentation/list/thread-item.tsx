// 组合单条会话的标题、选中状态、重命名和操作菜单。
'use client';
import { useLocale } from '../../../../../locale.js';
import { ThreadListItemPrimitive, useAuiState } from '@assistant-ui/react';
import { Loader2Icon } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ConversationThreadListEntry, ConversationThreadListMenu } from '../../../../../public.js';
import { ThreadRename } from './thread-item-rename.js';
import { ThreadItemMenu } from './thread-item-menu.js';

export interface ConversationThreadListArchiveOptionConfig {
  /** 是否显示归档会话列表；默认不显示。 */
  list?: boolean | undefined;
  /** 普通会话菜单中是否显示归档操作；默认显示。 */
  archive?: boolean | undefined;
  /** 归档会话菜单中是否显示取消归档操作；默认显示。 */
  unarchive?: boolean | undefined;
}

export type ConversationThreadListArchiveOption =
  | boolean
  | ConversationThreadListArchiveOptionConfig;

export interface ConversationThreadListRenameOptionConfig {
  /** 透传原生 input.maxLength；省略时不限制输入长度。 */
  maxLength?: number | undefined;
}

export type ConversationThreadListRenameOption =
  | boolean
  | ConversationThreadListRenameOptionConfig;

export type ConversationThreadListItemOptions =
  | boolean
  | {
      archive?: ConversationThreadListArchiveOption | undefined;
      rename?: ConversationThreadListRenameOption | undefined;
      delete?: boolean | undefined;
    };

export interface ResolvedThreadItemActions {
  rename: boolean;
  renameMaxLength?: number | undefined;
  archive: boolean;
  unarchive: boolean;
  delete: boolean;
}

export const DEFAULT_THREAD_ITEM_ACTIONS: ResolvedThreadItemActions = {
  rename: true,
  archive: true,
  unarchive: true,
  delete: true,
};

export function resolveThreadItemActions(
  options?: ConversationThreadListItemOptions,
): ResolvedThreadItemActions {
  if (options === false) {
    return { rename: false, archive: false, unarchive: false, delete: false };
  }
  if (options === undefined || options === true) {
    return DEFAULT_THREAD_ITEM_ACTIONS;
  }
  const archiveOption = options.archive;
  const archive = archiveOption === false
    ? false
    : typeof archiveOption === 'object'
      ? archiveOption.archive ?? true
      : true;
  const unarchive = archiveOption === false
    ? false
    : typeof archiveOption === 'object'
      ? archiveOption.unarchive ?? true
      : true;
  return {
    rename: options.rename !== false,
    renameMaxLength: typeof options.rename === 'object' ? options.rename.maxLength : undefined,
    archive,
    unarchive,
    delete: options.delete ?? true,
  };
}

export const ThreadListItemOptionsContext = /* @__PURE__ */ createContext<ResolvedThreadItemActions | undefined>(undefined);

export interface ConversationThreadListItemProps {
  onNavigate?: (() => void) | undefined;
  /** 条目菜单开关：重命名、归档和删除默认全部开启，也可继承列表配置。 */
  options?: ConversationThreadListItemOptions | undefined;
  /** 自定义条目操作菜单：接收内置默认菜单项和当前会话信息，返回最终菜单项列表。 */
  menu?: ConversationThreadListMenu | undefined;
  /** 自定义行内标题区域（保留点击切换、运行态图标、行内重命名与操作菜单）。 */
  renderTitle?: ((item: ConversationThreadListEntry, defaultTitle: ReactNode) => ReactNode) | undefined;
}

export function ConversationThreadListItemComposition(props: ConversationThreadListItemProps) {
  const inheritedActions = useContext(ThreadListItemOptionsContext);
  const actions = props.options !== undefined
    ? resolveThreadItemActions(props.options)
    : (inheritedActions ?? DEFAULT_THREAD_ITEM_ACTIONS);
  return (
    <ConfiguredThreadListItem
      actions={actions}
      menu={props.menu}
      renderTitle={props.renderTitle}
      onNavigate={props.onNavigate}
    />
  );
}

// 单条历史会话项：包含标题、运行中状态图标、行内重命名输入框与右侧操作菜单。
function ConfiguredThreadListItem({
  actions,
  menu,
  renderTitle,
  onNavigate,
}: {
  onNavigate?: (() => void) | undefined;
  actions: ResolvedThreadItemActions;
  menu?: ConversationThreadListMenu | undefined;
  renderTitle?: ((item: ConversationThreadListEntry, defaultTitle: ReactNode) => ReactNode) | undefined;
}) {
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
  const labels = useLocale('threadList');
  const [isRenaming, setIsRenaming] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const titleRef = useRef<HTMLSpanElement>(null);
  const revealTitle = !isRenaming && (hovered || focusVisible);
  useEffect(() => {
    const text = titleRef.current;
    const viewport = text?.parentElement;
    if (!revealTitle || !text?.animate || !viewport || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // 固定外层裁剪区域，只平移完整文字，避免逐帧改变文字排版和测量宽度。
    text.style.width = 'max-content';
    let animation: Animation | undefined;
    const observer = new ResizeObserver(() => {
      animation?.cancel();
      const overflow = text.offsetWidth - viewport.clientWidth;
      if (overflow <= 0 || !viewport.clientWidth) return;
      animation = text.animate(
        [{ transform: 'translateX(0)' }, { transform: `translateX(-${overflow}px)` }],
        { delay: 500, duration: Math.max(1500, (overflow / 24) * 1000), easing: 'linear', fill: 'forwards' },
      );
    });
    observer.observe(viewport);
    observer.observe(text);
    return () => {
      observer.disconnect();
      animation?.cancel();
      text.style.removeProperty('width');
    };
  }, [revealTitle, title]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (isRenaming || !restoreFocus.current) return;
    restoreFocus.current = false;
    triggerRef.current?.focus();
  }, [isRenaming]);
  const defaultTitle = (
    <span data-agent-ui-owned='' data-slot='aui_thread-list-item-title' className='min-w-0 flex-1 overflow-hidden'>
      <span ref={titleRef} data-agent-ui-owned='' className='block truncate'>
        <ThreadListItemPrimitive.Title fallback={labels.newChat} />
      </span>
    </span>
  );
  return (
    <ThreadListItemPrimitive.Root
      data-agent-ui-owned=''
      data-slot='aui_thread-list-item'
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className='group/thread-list-item hover:bg-muted focus-visible:bg-muted data-active:bg-muted has-focus-visible:bg-muted has-data-[state=open]:bg-muted relative flex h-8 items-center rounded-md transition-colors focus-visible:outline-none'
    >
      {isRenaming ? (
        <ThreadRename
          label={labels.rename}
          maxLength={actions.renameMaxLength}
          onDone={(focus) => {
            restoreFocus.current = focus;
            setIsRenaming(false);
          }}
        />
      ) : (
        <ThreadListItemPrimitive.Trigger
          ref={triggerRef}
          onFocus={(event) => setFocusVisible(event.currentTarget.matches(':focus-visible'))}
          onBlur={() => setFocusVisible(false)}
          onClick={onNavigate}
          data-agent-ui-owned=''
          data-slot='aui_thread-list-item-trigger'
          className='focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-center rounded-md px-2.5 text-start text-sm outline-none group-hover/thread-list-item:pe-9 group-has-focus-visible/thread-list-item:pe-9 group-has-data-[state=open]/thread-list-item:pe-9 group-data-active/thread-list-item:pe-9 focus-visible:ring-1'
        >
          {isRunning && (
            <Loader2Icon aria-hidden className='text-muted-foreground me-1.5 size-3.5 shrink-0 animate-spin' />
          )}
          {renderTitle ? renderTitle(entry, defaultTitle) : defaultTitle}
          {isRunning && (
            <span data-agent-ui-owned='' className='sr-only'>
              {labels.running}
            </span>
          )}
        </ThreadListItemPrimitive.Trigger>
      )}
      <ThreadItemMenu actions={actions} menu={menu} entry={entry} isRenaming={isRenaming} onRename={() => setIsRenaming(true)} />
    </ThreadListItemPrimitive.Root>
  );
}
