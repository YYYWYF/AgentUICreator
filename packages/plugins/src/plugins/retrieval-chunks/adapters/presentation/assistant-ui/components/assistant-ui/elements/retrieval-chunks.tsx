// 知识库检索片段卡片：展示检索中状态、命中片段正文、来源与相关度分数条。
'use client';

import type { ComponentProps } from 'react';
import { DatabaseIcon } from 'lucide-react';
import { cn } from '../../../../../vendor-generated/assistant-ui/lib/utils.js';
import {
  field,
  mono,
  paper,
  ShimmerLabel,
} from '../../../../../vendor-generated/assistant-ui/components/assistant-ui/elements/surfaces.js';
import {
  announced,
  pct,
  take,
} from '../../../../../vendor-generated/assistant-ui/components/assistant-ui/utils/range.js';

export interface RetrievalChunk {
  id: string;
  source: string;
  locator: string;
  score: number;
  text: string;
}

// 检索片段卡片主体：组合片段正文、来源标签与相关度进度条。
export function RetrievalChunks({
  query,
  chunks,
  visibleCount,
  searching,
  labels,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'children' | 'query' | 'chunks' | 'visibleCount' | 'searching'> & {
  query: string;
  chunks: readonly RetrievalChunk[];
  visibleCount: number;
  searching: boolean;
  labels?: { retrieving: string; complete: string; relevance: string; score: string };
}) {
  return (
    <div
      data-agent-ui-owned=''
      data-slot='retrieval-chunks'
      className={cn('flex w-full max-w-sm flex-col gap-2.5', className)}
      {...props}
    >
      <span
        data-agent-ui-owned=''
        className={cn(
          field,
          'text-foreground/70 inline-flex w-fit items-center gap-1.5 rounded-full px-3.5 py-2 text-xs',
        )}
      >
        <DatabaseIcon className='text-muted-foreground size-3' />
        {query}
      </span>

      <div data-agent-ui-owned='' className='text-muted-foreground text-xs'>
        {searching ? (
          <ShimmerLabel data-agent-ui-owned='' className='relative inline-block leading-none'>
            {labels?.retrieving ?? 'Retrieving'}
          </ShimmerLabel>
        ) : (
          <span data-agent-ui-owned='' className='fade-in animate-in duration-300'>
            {labels?.complete.replace('{count}', String(chunks.length)) ?? `${chunks.length} passages above threshold`}
          </span>
        )}
      </div>

      <div data-agent-ui-owned='' className={cn('flex flex-col gap-1.5', searching && 'min-h-[7rem]')}>
        {take(chunks, visibleCount).map((chunk) => (
          <div
            data-agent-ui-owned=''
            key={chunk.id}
            className={cn(
              paper,
              'fade-in slide-in-from-bottom-1 animate-in fill-mode-both flex flex-col gap-1.5 rounded-2xl px-3.5 py-2.5 duration-300',
            )}
          >
            <div data-agent-ui-owned='' className='flex items-baseline gap-2'>
              <span
                data-agent-ui-owned=''
                className='text-foreground/90 min-w-0 flex-1 truncate text-[13px] font-medium'
              >
                {chunk.source}
              </span>
              <span data-agent-ui-owned='' className={cn(mono, 'text-muted-foreground shrink-0')}>
                {chunk.locator}
              </span>
              <span
                data-agent-ui-owned=''
                className={cn(
                  mono,
                  'shrink-0 tabular-nums',
                  chunk.score >= 0.8 ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
                )}
              >
                {chunk.score.toFixed(2)}
              </span>
            </div>
            <p data-agent-ui-owned='' className='text-muted-foreground line-clamp-2 text-xs leading-relaxed'>
              {chunk.text}
            </p>
            <span
              data-agent-ui-owned=''
              role='meter'
              aria-label={labels?.relevance.replace('{source}', chunk.source) ?? `${chunk.source} relevance score`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={announced(pct(chunk.score, 1))}
              aria-valuetext={
                labels?.score.replace('{score}', chunk.score.toFixed(2)) ?? `${chunk.score.toFixed(2)} of 1.00`
              }
              className='bg-foreground/[0.06] inset-ring-border h-[2px] w-full overflow-hidden rounded-full inset-ring forced-colors:outline'
            >
              <span
                data-slot='agent-ui-retrieval-score-fill'
                className='block h-full rounded-full bg-blue-500/70 transition-[width] duration-500 forced-color-adjust-none dark:bg-blue-400/70'
                style={{ width: `${pct(chunk.score, 1)}%` }}
              />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
