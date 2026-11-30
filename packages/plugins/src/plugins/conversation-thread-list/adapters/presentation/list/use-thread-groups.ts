'use client';

import { useLocale } from '../../../../../locale.js';
import { useAuiState } from '@assistant-ui/react';
import { useMemo, useSyncExternalStore } from 'react';

export const dateGroupLabel = (date: Date | undefined, startOfToday: number, startOfYesterday: number): string => {
  if (!date || date.getTime() >= startOfToday) return 'Today';
  if (date.getTime() >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
};

export const startOfLocalDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

export const subscribeToNextDay = (onDayChange: () => void) => {
  let timeout: number;
  const scheduleNextDay = () => {
    const now = new Date();
    const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    timeout = window.setTimeout(() => {
      onDayChange();
      scheduleNextDay();
    }, startOfTomorrow - now.getTime());
  };
  scheduleNextDay();
  return () => window.clearTimeout(timeout);
};

export const getStartOfToday = () => startOfLocalDay(new Date());

// A server render and hydration see no day start, so a prerender never reads
// the clock; a client-only mount groups on its first render.
export const getServerStartOfToday = () => undefined;

export const useStartOfToday = () =>
  useSyncExternalStore<number | undefined>(subscribeToNextDay, getStartOfToday, getServerStartOfToday);

export type ThreadListGroup = { id: string; label: string; indices: number[] };

/**
 * Filters the thread list by title and groups last activity into Today,
 * Yesterday and Earlier, preserving server/page order within each dated group.
 * Undated conversations, including local new threads, lead the Today group.
 * `groups` is null when no thread carries a date
 * or while the local day start is unknown during server render and hydration,
 * in which case `filteredIndices` keeps the runtime order.
 */
export const useThreadListGroups = (searchQuery = '') => {
  const messages = useLocale('threadList');
  const threadIds = useAuiState((s) => s.threads.threadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);

  const query = searchQuery.trim().toLowerCase();
  const startOfToday = useStartOfToday();

  return useMemo(() => {
    const itemsById = new Map(threadItems.map((item) => [item.id, item]));
    const dates = threadIds.map((id) => itemsById.get(id)?.lastMessageAt);
    const filteredIndices = threadIds
      .map((id, index) => ({ id, index }))
      .filter(({ id }) => !query || (itemsById.get(id)?.title || messages.newChat).toLowerCase().includes(query))
      .map(({ index }) => index);
    if (startOfToday === undefined || !filteredIndices.some((index) => dates[index])) {
      return { threadIds, filteredIndices, groups: null };
    }

    const yesterday = new Date(startOfToday);
    yesterday.setDate(yesterday.getDate() - 1);
    const startOfYesterday = yesterday.getTime();
    const result: ThreadListGroup[] = [
      { id: 'Today', label: messages.today, indices: [] },
      { id: 'Yesterday', label: messages.yesterday, indices: [] },
      { id: 'Earlier', label: messages.earlier, indices: [] },
    ];
    const groupsById = new Map(result.map((group) => [group.id, group]));
    const undated = filteredIndices.filter((index) => !dates[index]);
    const dated = filteredIndices.filter((index) => dates[index]);
    for (const index of [...undated, ...dated]) {
      const id = dateGroupLabel(dates[index], startOfToday, startOfYesterday);
      groupsById.get(id)?.indices.push(index);
    }
    return {
      threadIds,
      filteredIndices,
      groups: result.filter((group) => group.indices.length > 0),
    };
  }, [threadIds, threadItems, query, startOfToday, messages]);
};
