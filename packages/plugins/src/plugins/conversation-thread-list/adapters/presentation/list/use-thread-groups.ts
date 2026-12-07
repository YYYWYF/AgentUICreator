// 计算会话分组与排序结果，并保留配置要求的列表顺序。
'use client';

import { useLocale } from '../../../../../locale.js';
import { useAuiState } from '@assistant-ui/react';
import { useMemo, useSyncExternalStore } from 'react';
import type { ConversationThreadListOptions } from '../../../../../public.js';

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

// SSR 渲染阶段不读取本地时间，避免服务端与浏览器结果不一致；客户端挂载后再按日期分组。
export const getServerStartOfToday = () => undefined;

export const useStartOfToday = () =>
  useSyncExternalStore<number | undefined>(subscribeToNextDay, getStartOfToday, getServerStartOfToday);

export type ThreadListGroup = { id: string; label: string; indices: number[] };

/**
 * 历史会话的搜索筛选、日期分组与排序逻辑：
 * - 按标题关键词筛选，默认按最后活动时间分为今天、昨天、更早；
 * - 无日期的新会话排在“今天”最前面；
 * - 未提供日期或 SSR 尚未获取到本地时间时，groups 为 null，保持原始顺序；
 * - 支持通过 groupBy / groups / sortCompare 覆盖分组与组内排序。
 */
export const useThreadListGroups = (searchQuery = '', { groupBy, groups: configuredGroups, sortCompare }: ConversationThreadListOptions = {}) => {
  const messages = useLocale('threadList');
  const threadIds = useAuiState((s) => s.threads.threadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);

  const query = searchQuery.trim().toLowerCase();
  const startOfToday = useStartOfToday();

  return useMemo(() => {
    const itemsById = new Map(threadItems.map((item) => [item.id, item]));
    const dates = threadIds.map((id) => itemsById.get(id)?.lastMessageAt);
    // 保存原始索引，筛选和排序后仍能定位到 Runtime 中正确的会话。
    const filteredIndices = threadIds
      .map((id, index) => ({ id, index }))
      .filter(({ id }) => !query || (itemsById.get(id)?.title || messages.newChat).toLowerCase().includes(query))
      .map(({ index }) => index);
    const sortIndices = (indices: number[]) => sortCompare
      ? indices.sort((a, b) => sortCompare(
        itemsById.get(threadIds[a]!) ?? { id: threadIds[a]! },
        itemsById.get(threadIds[b]!) ?? { id: threadIds[b]! },
      ))
      : indices;
    if (startOfToday === undefined || (!groupBy && !filteredIndices.some((index) => dates[index]))) {
      return { threadIds, filteredIndices: sortIndices(filteredIndices), groups: null };
    }

    const yesterday = new Date(startOfToday);
    yesterday.setDate(yesterday.getDate() - 1);
    const startOfYesterday = yesterday.getTime();
    const defaults = [
      { id: 'Today', label: messages.today, indices: [] },
      { id: 'Yesterday', label: messages.yesterday, indices: [] },
      { id: 'Earlier', label: messages.earlier, indices: [] },
    ];
    // 分组 ID 用于稳定识别，显示标题使用 label，二者分开避免翻译影响分组。
    const result: ThreadListGroup[] = (configuredGroups ?? (groupBy ? [] : defaults))
      .map(({ id, label }) => ({ id, label, indices: [] }));
    const groupsById = new Map(result.map((group) => [group.id, group]));
    const undated = filteredIndices.filter((index) => !dates[index]);
    const dated = filteredIndices.filter((index) => dates[index]);
    const now = new Date(startOfToday);
    for (const index of groupBy ? filteredIndices : [...undated, ...dated]) {
      const id = groupBy
        ? groupBy(itemsById.get(threadIds[index]!) ?? { id: threadIds[index]! }, { now })
        : dateGroupLabel(dates[index], startOfToday, startOfYesterday);
      let group = groupsById.get(id);
      if (!group) {
        group = { id, label: groupBy ? id : defaults.find(group => group.id === id)?.label ?? id, indices: [] };
        groupsById.set(id, group);
        result.push(group);
      }
      group.indices.push(index);
    }
    return {
      threadIds,
      filteredIndices,
      groups: result.filter((group) => group.indices.length > 0)
        .map(group => ({ ...group, indices: sortIndices(group.indices) })),
    };
  }, [threadIds, threadItems, query, startOfToday, messages, groupBy, configuredGroups, sortCompare]);
};
