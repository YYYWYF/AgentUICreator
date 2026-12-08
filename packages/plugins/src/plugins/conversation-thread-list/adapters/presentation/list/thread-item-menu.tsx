// 展示单条会话的重命名、归档、删除及自定义扩展操作。
'use client';
import { useLocale } from '../../../../../locale.js';
import { ThreadListItemMorePrimitive, useAui, useAuiState } from '@assistant-ui/react';
import { ArchiveIcon, ArchiveRestoreIcon, MoreHorizontalIcon, PencilIcon, TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '../../../../../internal/adapters-generated/assistant-ui/components/ui/button.js';
import { usePortalContainer } from '../../../../../internal/style-boundary/AgentUIRoot.js';
import { deleteThreadWithSelectionRecovery } from '../../../../../internal/thread-delete-recovery.js';
import type {
  ConversationThreadListEntry,
  ConversationThreadListMenu,
  ConversationThreadListMenuItem,
} from '../../../../../public.js';
import type { ResolvedThreadItemActions } from './thread-item.js';

// 单条会话的“更多”操作菜单（内置重命名、归档/取消归档、删除，并支持通过 menu 扩展或重排）。
export function ThreadItemMenu({
  actions,
  menu,
  entry,
  isRenaming,
  onRename,
}: {
  actions: ResolvedThreadItemActions;
  menu?: ConversationThreadListMenu | undefined;
  entry: ConversationThreadListEntry;
  isRenaming: boolean;
  onRename: () => void;
}) {
  const portalContainer = usePortalContainer();
  const aui = useAui();
  const archived = entry.status === 'archived';
  const canUnarchive = useAuiState((s) => s.threads.canUnarchive);
  const labels = useLocale('threadList');
  const renameMenuClose = useRef(false);
  const itemClass =
    'hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none';
  const dangerItemClass =
    'text-destructive hover:bg-destructive/10 hover:text-destructive focus:bg-destructive/10 focus:text-destructive data-[disabled]:pointer-events-none data-[disabled]:opacity-50 flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none';

  const defaultItems: ConversationThreadListMenuItem[] = [];
  if (actions.rename) {
    defaultItems.push({
      key: 'rename',
      label: labels.rename,
      icon: <PencilIcon aria-hidden className='size-4' />,
      onClick: () => {
        renameMenuClose.current = true;
        onRename();
      },
    });
  }
  if (!archived && actions.archive) {
    defaultItems.push({
      key: 'archive',
      label: labels.archive,
      icon: <ArchiveIcon aria-hidden className='size-4' />,
      onClick: () => {
        aui.threadListItem.archive();
      },
    });
  }
  if (archived && actions.unarchive) {
    defaultItems.push({
      key: 'unarchive',
      label: labels.unarchive,
      icon: <ArchiveRestoreIcon aria-hidden className='size-4' />,
      disabled: !canUnarchive,
      onClick: () => {
        aui.threadListItem.unarchive();
      },
    });
  }
  if (actions.delete) {
    defaultItems.push({
      key: 'delete',
      label: labels.delete,
      icon: <TrashIcon aria-hidden className='size-4' />,
      danger: true,
      onClick: () => {
        void deleteThreadWithSelectionRecovery(aui.threadListItem.getState().id, {
          getActiveId: () => aui.threads.getState().mainThreadId,
          subscribe: (listener) => aui.subscribe(listener),
          delete: () => aui.threadListItem.delete(),
          select: (id) => aui.threads.switchToThread(id),
          isActiveEmpty: () =>
            !aui.thread.getState().isRunning &&
            aui.thread.getState().messages.length === 0 &&
            aui.composer.getState().isEmpty,
        }).catch(() => {
          /* 删除失败的错误提示已由底层会话操作统一上报，这里不重复弹窗。 */
        });
      },
    });
  }

  const items = menu ? menu(defaultItems, entry) : defaultItems;
  if (items.length === 0) {
    return null;
  }

  return (
    <ThreadListItemMorePrimitive.Root sharedFocusGroup>
      <ThreadListItemMorePrimitive.Trigger asChild>
        <Button
          variant='ghost'
          size='icon'
          data-slot='agent-ui-thread-action-more'
          className='data-[state=open]:bg-accent absolute end-1.5 top-1/2 size-6 -translate-y-1/2 p-0 opacity-0 group-hover/thread-list-item:opacity-100 group-has-focus-visible/thread-list-item:opacity-100 group-data-active/thread-list-item:opacity-100 data-[state=open]:opacity-100'
        >
          <MoreHorizontalIcon aria-hidden className='size-3.5' />
          <span data-agent-ui-owned='' className='sr-only'>
            {labels.moreOptions}
          </span>
        </Button>
      </ThreadListItemMorePrimitive.Trigger>
      {/* 进入行内重命名时先关闭菜单，避免关闭动画抢走重命名输入框的焦点 */}
      {portalContainer !== null && !isRenaming && (
        <ThreadListItemMorePrimitive.Content
          side='right'
          align='start'
          sideOffset={6}
          portalProps={portalContainer === undefined ? undefined : { container: portalContainer }}
          onCloseAutoFocus={(event) => {
            if (!renameMenuClose.current) return;
            renameMenuClose.current = false;
            event.preventDefault();
          }}
          data-slot='agent-ui-thread-action-menu'
          className='bg-popover text-popover-foreground data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:animate-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 min-w-32 overflow-hidden rounded-xl border p-1.5'
        >
          {items.map((menuItem) => (
            <ThreadListItemMorePrimitive.Item
              key={menuItem.key}
              disabled={menuItem.disabled}
              data-slot={`agent-ui-thread-action-${menuItem.key}`}
              className={menuItem.danger ? dangerItemClass : itemClass}
              onSelect={() => {
                if (menuItem.disabled) return;
                void menuItem.onClick?.(entry);
              }}
            >
              {menuItem.icon}
              {menuItem.label}
            </ThreadListItemMorePrimitive.Item>
          ))}
        </ThreadListItemMorePrimitive.Content>
      )}
    </ThreadListItemMorePrimitive.Root>
  );
}
