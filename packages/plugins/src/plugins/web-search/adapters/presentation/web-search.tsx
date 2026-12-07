// 网页搜索的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import {
  ConversationToolResult,
  WebSearch,
  type ConversationToolCallProps,
  type UIPluginElementProps,
  type WebSearchProps,
} from '../../../../public.js';
import { projectWebSearch } from './projection.js';
export interface WebSearchPluginProps extends ConversationToolCallProps, UIPluginElementProps {
  visibleResults?: ComponentProps<typeof WebSearch>['visibleResults'];
  renderSearch?: (props: WebSearchProps, tool: ConversationToolCallProps) => ReactNode;
  Fallback?: ComponentType<ConversationToolCallProps>;
}
// 网页搜索入口：连接结果、搜索状态与统一语言文案。
export function CanonicalWebSearch({
  visibleResults,
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  renderSearch,
  Fallback = ConversationToolResult,
  ...tool
}: WebSearchPluginProps) {
  const rootProps = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  const view = projectWebSearch(tool);
  if (view === null) {
    return <Fallback {...tool} />;
  }
  const props: WebSearchProps = {
    ...view,
    ...(visibleResults === undefined ? {} : { visibleResults }),
    ...rootProps,
  };
  return <>{renderSearch ? renderSearch(props, tool) : <WebSearch {...props} />}</>;
}
