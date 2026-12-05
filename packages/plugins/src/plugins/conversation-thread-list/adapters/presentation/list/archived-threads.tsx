// 展示归档会话区域，并处理该区域的展开收起。
'use client';

import { useContext } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { ConversationThreadListItemByIndex, useLocale, useConversation, type ConversationThreadListOptions } from '../../../../../public.js';
import { ThreadListOptionsContext, PolicyThreadListItem } from './policy-context.js';

export function ArchivedThreadList({ searchQuery, sortCompare }: { searchQuery: string } & Pick<ConversationThreadListOptions, 'sortCompare'>) {
  const labels = useLocale('threadList');
  const { components } = useContext(ThreadListOptionsContext);
  const ids = useConversation((s) => s.threads.archivedThreadIds);
  const items = useAuiState((s) => s.threads.threadItems);
  const byId = new Map(items.map(item => [item.id, item]));
  const titles = new Map(items.map((item) => [item.id, typeof item.title === 'string' ? item.title : labels.newChat]));
  const query = searchQuery.trim().toLowerCase();
  const indices = ids
    .map((id, index) => ({ id, index }))
    .filter(({ id }) => !query || (titles.get(id) ?? labels.newChat).toLowerCase().includes(query));
  if (sortCompare) indices.sort((a, b) => sortCompare(byId.get(a.id) ?? { id: a.id }, byId.get(b.id) ?? { id: b.id }));
  if (!indices.length) {
    return null;
  }
  return (
    <details data-slot='agent-ui-archived-threads'>
      <summary className='cursor-pointer px-2.5 py-2 text-sm'>{labels.archived}</summary>
      {indices.map(({ id, index }) => (
        <ConversationThreadListItemByIndex
          key={id}
          index={index}
          archived
          components={{ ThreadListItem: components?.ThreadListItem ?? PolicyThreadListItem }}
        />
      ))}
    </details>
  );
}
