// 将工具或消息中的原始数据校验并转换为网页搜索所需结构；无效输入交回默认展示。
import type { ConversationToolCallProps, WebSearchResult } from '../../../../public.js';
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function projectWebSearch(props: ConversationToolCallProps) {
  const searching = props.status.type === 'running';
  const raw = record(props.result).results;
  const results = Array.isArray(raw)
    ? raw.filter((value): value is WebSearchResult => {
        const item = record(value);
        return (
          typeof item.title === 'string' &&
          typeof item.domain === 'string' &&
          (item.url === undefined || typeof item.url === 'string') &&
          (item.snippet === undefined || typeof item.snippet === 'string')
        );
      })
    : [];
  if (
    props.isError ||
    props.status.type === 'incomplete' ||
    props.status.type === 'requires-action' ||
    (!searching && (!Array.isArray(raw) || results.length !== raw.length))
  ) {
    return null;
  }
  const query = record(props.args).query;
  return { query: typeof query === 'string' ? query : '', results, searching };
}
