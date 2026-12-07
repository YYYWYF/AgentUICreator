// 展示继续加载会话的入口，以及加载中或失败状态。
'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Button, Skeleton, useLocale } from '../../../../../public.js';

export type ThreadListLoadMoreMode = 'manual' | 'scroll';
// 滚动保护状态：防止用户折叠分组时误触发触底自动加载。
export interface ThreadListScrollGuard {
  paused: boolean;
  readyForScroll: boolean;
  scrollTop: number;
}

/**
 * 历史列表底部分页加载组件：
 * - mode="manual"：通过按钮手动加载下一页；
 * - mode="scroll"：在列表滚动容器内监听触底，自动触发加载下一页。
 */
export function ThreadListPagination({ error, mode = 'manual', scrollRoot, scrollGuard }: {
  error?: string | undefined;
  mode?: ThreadListLoadMoreMode | undefined;
  scrollRoot: RefObject<HTMLDivElement | null>;
  scrollGuard: RefObject<ThreadListScrollGuard>;
}) {
  const aui = useAui();
  const messages = useLocale('threadList');
  const hasMore = useAuiState((state) => state.threads.hasMore);
  const isLoading = useAuiState((state) => state.threads.isLoading);
  const isLoadingMore = useAuiState((state) => state.threads.isLoadingMore);
  const sentinel = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const [failed, setFailed] = useState(false);
  const hasError = error !== undefined || failed;
  const loadMore = useCallback(async () => {
    // 最后一页提交后，已经排队的滚动回调也必须读取最新的结束状态。
    const state = aui.threads.getState();
    if (inFlight.current || state.isLoading || state.isLoadingMore || !state.hasMore) return;
    inFlight.current = true;
    setFailed(false);
    try {
      await aui.threads.loadMore();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
    }
  }, [aui]);

  useEffect(() => {
    const root = scrollRoot.current;
    const target = sentinel.current;
    if (mode !== 'scroll' || !root || !target || !hasMore || isLoading || isLoadingMore || hasError) return;
    const guard = scrollGuard.current;
    guard.scrollTop = root.scrollTop;
    const atBottom = () => root.scrollHeight - root.clientHeight - root.scrollTop <= 80;
    // 折叠只能暂停；只有列表内新发生的向下滚动操作才能恢复加载。
    const prepareDownScroll = (allowImmediate: boolean) => {
      if (!guard.paused || root.scrollHeight <= root.clientHeight) return;
      guard.scrollTop = root.scrollTop;
      guard.readyForScroll = true;
      if (allowImmediate && atBottom()) {
        guard.paused = false;
        guard.readyForScroll = false;
        void loadMore();
      }
    };
    const onScroll = () => {
      const previous = guard.scrollTop;
      guard.scrollTop = root.scrollTop;
      if (guard.paused) {
        if (!guard.readyForScroll || root.scrollTop <= previous) return;
        guard.paused = false;
        guard.readyForScroll = false;
      }
      if (atBottom()) void loadMore();
    };
    const onWheel = (event: WheelEvent) => { if (event.deltaY > 0) prepareDownScroll(true); };
    let touchY: number | undefined;
    const onTouchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY; };
    const onTouchMove = (event: TouchEvent) => {
      const next = event.touches[0]?.clientY;
      if (next !== undefined && touchY !== undefined && next < touchY) prepareDownScroll(true);
      touchY = next;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || !['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)) return;
      const element = event.target instanceof Element ? event.target : null;
      if (element?.closest('input, textarea, select, [contenteditable="true"]')) return;
      // 按钮上的空格键用于触发操作（包括折叠），不应同时滚动列表。
      if (event.key === ' ' && element?.closest('button, a, [role="button"]')) return;
      prepareDownScroll(true);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== root) return;
      const rect = root.getBoundingClientRect();
      if (event.clientX <= rect.left + 20 || event.clientX >= rect.right - 20) prepareDownScroll(false);
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: true });
    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('pointerdown', onPointerDown);
    let observing = true;
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      if (observing && !guard.paused && entries.some(entry => entry.isIntersecting)) void loadMore();
    }, { root, rootMargin: '0px 0px 80px 0px' });
    observer?.observe(target);
    return () => {
      observing = false;
      observer?.disconnect();
      root.removeEventListener('scroll', onScroll);
      root.removeEventListener('wheel', onWheel);
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('pointerdown', onPointerDown);
    };
  }, [mode, scrollRoot, scrollGuard, hasMore, isLoading, isLoadingMore, hasError, loadMore]);

  if (!hasMore) return null;

  return (
    <div ref={sentinel} className='conversation-thread-list-pagination' data-slot='agent-ui-thread-list-pagination'>
      {hasError && (
        <div role='alert' className='conversation-thread-list-error'>
          <strong>{messages.loadFailed}</strong>
          {error && <span>{error}</span>}
        </div>
      )}
      {(mode === 'manual' || hasError) && <Button
        aria-busy={isLoadingMore}
        data-slot={mode === 'manual' ? 'agent-ui-thread-list-load-more' : 'agent-ui-thread-list-retry'}
        disabled={isLoading || isLoadingMore || !hasMore}
        size='sm'
        variant='outline'
        onClick={() => { void loadMore(); }}
      >
        {isLoadingMore ? messages.loading : hasError ? messages.retry : messages.loadMore}
      </Button>}
      {mode === 'scroll' && isLoadingMore && <div className='conversation-thread-list-loading' role='status' aria-label={messages.loading}>
        <div className='conversation-thread-list-loading-placeholders' aria-hidden='true'>
          <div className='conversation-thread-list-loading-row'><Skeleton className='conversation-thread-list-loading-bar' /></div>
          <div className='conversation-thread-list-loading-row'><Skeleton className='conversation-thread-list-loading-bar' /></div>
        </div>
      </div>}
    </div>
  );
}
