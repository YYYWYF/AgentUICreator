// 单个任务卡片展示组件：组合状态图标、折叠标题栏、操作区、内部对话记录与结果区。
'use client';

import { useLocale } from '../../../../../../locale.js';

import { Children, type ComponentProps, type ReactNode, useState } from 'react';
import { Ban, CircleDashedIcon, CheckIcon, ChevronRightIcon, Loader2Icon, XIcon } from 'lucide-react';
import { cn } from '../../../../../vendor-generated/assistant-ui/lib/utils.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip';
import { mono, paper } from '../../../../../vendor-generated/assistant-ui/components/assistant-ui/elements/surfaces.js';

export type TaskCardState = 'working' | 'waiting' | 'done' | 'failed' | 'cancelled' | 'missing-result';

const isRenderable = (node: ReactNode) => node !== undefined && node !== null && node !== false && node !== true;

// 任务状态图标（完成 / 失败 / 取消 / 进行中 / 等待中）。
export function TaskStateIcon({ state, className }: { state: TaskCardState; className?: string }) {
  if (state === 'missing-result') {
    return <CircleDashedIcon aria-hidden className={cn('text-muted-foreground size-3.5 shrink-0', className)} />;
  }
  if (state === 'done') {
    return <CheckIcon aria-hidden className={cn('size-3.5 shrink-0 text-emerald-500', className)} />;
  }
  if (state === 'failed') {
    return <XIcon aria-hidden className={cn('text-destructive size-3.5 shrink-0', className)} />;
  }
  if (state === 'cancelled') {
    return <Ban aria-hidden className={cn('text-muted-foreground size-3.5 shrink-0', className)} />;
  }
  if (state === 'working') {
    return (
      <Loader2Icon
        aria-hidden
        className={cn('text-muted-foreground size-3.5 shrink-0 animate-spin motion-reduce:animate-none', className)}
      />
    );
  }
  return (
    <span
      data-agent-ui-owned=''
      aria-hidden
      className={cn('border-foreground/35 m-1 size-1.5 shrink-0 rounded-full border', className)}
    />
  );
}

function TaskHeaderText({ text, className }: { text: string; className: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span data-agent-ui-owned='' />} className={cn('min-w-0 truncate', className)}>
        {text}
      </TooltipTrigger>
      <TooltipContent>
        <span
          data-agent-ui-owned=''
          className='max-h-[min(50vh,var(--available-height))] min-w-0 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]'
        >
          {text}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

// 任务卡片主体：包含顶部可折叠状态栏、操作区、展开后的对话详情与底部结果区。
export function TaskCard({
  label,
  meta,
  state,
  elapsed,
  actions,
  summary,
  result,
  open,
  onOpenChange,
  children,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children' | 'label' | 'state' | 'summary' | 'result' | 'open' | 'onOpenChange'> & {
  label: string;
  meta?: string | undefined;
  state: TaskCardState;
  elapsed?: string | undefined;
  actions?: ReactNode | undefined;
  summary?: ReactNode | undefined;
  result?: ReactNode | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children?: ReactNode | undefined;
}) {
  const messages = useLocale('tasks');
  const hasTranscript = Children.toArray(children).length > 0;
  const hasDetails = hasTranscript || (state !== 'missing-result' && isRenderable(result));
  const inert = open !== undefined && onOpenChange === undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = open ?? uncontrolledOpen;
  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div
      data-agent-ui-owned=''
      data-slot='task-card'
      data-state={state}
      className={cn(paper, 'flex w-full max-w-sm flex-col overflow-hidden rounded-2xl', className)}
      {...props}
    >
      <button
        data-agent-ui-owned=''
        type='button'
        aria-expanded={hasDetails ? isOpen : undefined}
        disabled={!hasDetails || inert}
        onClick={toggle}
        className='hover:enabled:bg-foreground/[0.03] flex items-center gap-2.5 px-3.5 py-2.5 text-start transition-colors disabled:cursor-default'
      >
        <TaskStateIcon state={state} />
        <span data-agent-ui-owned='' className='sr-only'>
          {
            {
              working: messages.working,
              waiting: messages.waitingState,
              failed: messages.failedState,
              done: messages.doneState,
              cancelled: messages.cancelledState,
              'missing-result': messages.missingResultState,
            }[state]
          }
        </span>
        <span
          data-agent-ui-owned=''
          className='grid min-w-0 flex-1 grid-flow-col auto-cols-auto items-center gap-x-2.5'
        >
          <TaskHeaderText text={label} className='text-[13.5px]' />
          {meta !== undefined && <TaskHeaderText text={meta} className={cn(mono, 'text-muted-foreground text-end')} />}
        </span>
        {elapsed !== undefined && (
          <span data-agent-ui-owned='' className={cn(mono, 'text-muted-foreground shrink-0 tabular-nums')}>
            {elapsed}
          </span>
        )}
        {hasDetails && (
          <ChevronRightIcon
            aria-hidden
            className={cn(
              'text-muted-foreground size-3 shrink-0 transition-transform duration-200 motion-reduce:transition-none',
              isOpen && 'rotate-90',
            )}
          />
        )}
      </button>
      {isRenderable(summary) && (
        <div
          data-agent-ui-owned=''
          data-slot='task-card-summary'
          className='border-border/60 border-t px-3.5 py-2 text-xs leading-relaxed'
        >
          {summary}
        </div>
      )}
      {isRenderable(actions) && (
        <div data-agent-ui-owned='' data-slot='task-card-actions' className='border-border/60 border-t px-3.5 py-2.5'>
          {actions}
        </div>
      )}
      {hasTranscript && isOpen && (
        <div
          data-agent-ui-owned=''
          data-slot='task-card-transcript'
          className='border-border/60 flex flex-col gap-2 border-t px-3.5 py-2.5'
        >
          {children}
        </div>
      )}
      {isRenderable(result) && (isOpen || state === 'missing-result') && (
        <div
          data-agent-ui-owned=''
          data-slot='task-card-result'
          className='border-border/60 text-foreground/70 border-t px-3.5 py-2 text-xs leading-relaxed'
        >
          {result}
        </div>
      )}
    </div>
  );
}
