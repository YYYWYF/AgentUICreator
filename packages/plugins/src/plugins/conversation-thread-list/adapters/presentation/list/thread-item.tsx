// 组合单条会话的标题、选中状态、重命名和操作菜单。
'use client';
import { useLocale } from '../../../../../locale.js';
import { ThreadListItemPrimitive, useAuiState } from '@assistant-ui/react';
import { Loader2Icon } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ThreadRename } from './thread-item-rename.js';
import { ThreadItemMenu } from './thread-item-menu.js';

export interface ConversationThreadListArchiveOptionConfig {
  /** Show the archived conversations section. Defaults to false. */
  list?: boolean | undefined;
  /** Show the archive action in regular thread menus. Defaults to true. */
  archive?: boolean | undefined;
  /** Show the unarchive action in archived thread menus. Defaults to true. */
  unarchive?: boolean | undefined;
}

export type ConversationThreadListArchiveOption =
  | boolean
  | ConversationThreadListArchiveOptionConfig;

export type ConversationThreadListItemOptions =
  | boolean
  | {
      archive?: ConversationThreadListArchiveOption | undefined;
      rename?: boolean | undefined;
      delete?: boolean | undefined;
    };

export interface ResolvedThreadItemActions {
  rename: boolean;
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
    rename: options.rename ?? true,
    archive,
    unarchive,
    delete: options.delete ?? true,
  };
}

export const ThreadListItemOptionsContext = /* @__PURE__ */ createContext<ResolvedThreadItemActions | undefined>(undefined);

export interface ConversationThreadListItemProps {
  onNavigate?: (() => void) | undefined;
  /** Built-in item menu switches (rename, archive, delete). Defaults to all enabled, or inherits from list options. */
  options?: ConversationThreadListItemOptions | undefined;
}

export function ConversationThreadListItemComposition(props: ConversationThreadListItemProps) {
  const inheritedActions = useContext(ThreadListItemOptionsContext);
  const actions = props.options !== undefined
    ? resolveThreadItemActions(props.options)
    : (inheritedActions ?? DEFAULT_THREAD_ITEM_ACTIONS);
  return (
    <ConfiguredThreadListItem
      actions={actions}
      onNavigate={props.onNavigate}
    />
  );
}

/** Presentation only: all actions and navigation remain assistant-ui-owned. */
function ConfiguredThreadListItem({
  actions,
  onNavigate,
}: {
  onNavigate?: (() => void) | undefined;
  actions: ResolvedThreadItemActions;
}) {
  const isRunning = useAuiState((s) => s.threadListItem.isRunning);
  const labels = useLocale('threadList');
  const [isRenaming, setIsRenaming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (isRenaming || !restoreFocus.current) return;
    restoreFocus.current = false;
    triggerRef.current?.focus();
  }, [isRenaming]);
  return (
    <ThreadListItemPrimitive.Root
      data-agent-ui-owned=''
      data-slot='aui_thread-list-item'
      className='group/thread-list-item hover:bg-muted focus-visible:bg-muted data-active:bg-muted has-focus-visible:bg-muted has-data-[state=open]:bg-muted relative flex h-8 items-center rounded-md transition-colors focus-visible:outline-none'
    >
      {isRenaming ? (
        <ThreadRename
          label={labels.rename}
          onDone={(focus) => {
            restoreFocus.current = focus;
            setIsRenaming(false);
          }}
        />
      ) : (
        <ThreadListItemPrimitive.Trigger
          ref={triggerRef}
          onClick={onNavigate}
          data-agent-ui-owned=''
          data-slot='aui_thread-list-item-trigger'
          className='focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-center rounded-md px-2.5 text-start text-sm outline-none group-hover/thread-list-item:pe-9 group-has-focus-visible/thread-list-item:pe-9 group-has-data-[state=open]/thread-list-item:pe-9 group-data-active/thread-list-item:pe-9 focus-visible:ring-1'
        >
          {isRunning && (
            <Loader2Icon aria-hidden className='text-muted-foreground me-1.5 size-3.5 shrink-0 animate-spin' />
          )}
          <span data-agent-ui-owned='' data-slot='aui_thread-list-item-title' className='min-w-0 flex-1 truncate'>
            <ThreadListItemPrimitive.Title fallback={labels.newChat} />
          </span>
          {isRunning && (
            <span data-agent-ui-owned='' className='sr-only'>
              {labels.running}
            </span>
          )}
        </ThreadListItemPrimitive.Trigger>
      )}
      <ThreadItemMenu actions={actions} isRenaming={isRenaming} onRename={() => setIsRenaming(true)} />
    </ThreadListItemPrimitive.Root>
  );
}
