// 检索片段的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import {
  ConversationToolResult,
  RetrievalChunks,
  type ConversationToolCallProps,
  type RetrievalChunksProps,
  type UIPluginElementProps,
} from '../../../../public.js';
import { projectRetrievalChunks } from './projection.js';
export interface RetrievalChunksPluginProps extends ConversationToolCallProps, UIPluginElementProps {
  visibleCount?: ComponentProps<typeof RetrievalChunks>['visibleCount'];
  renderRetrieval?: (props: RetrievalChunksProps, tool: ConversationToolCallProps) => ReactNode;
  Fallback?: ComponentType<ConversationToolCallProps>;
}
// 检索片段入口：连接外部检索结果、进行中状态和统一语言文案。
export function CanonicalRetrievalChunks({
  visibleCount,
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  renderRetrieval,
  Fallback = ConversationToolResult,
  ...tool
}: RetrievalChunksPluginProps) {
  const rootProps = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  const view = projectRetrievalChunks(tool);
  if (view === null) {
    return <Fallback {...tool} />;
  }
  const props: RetrievalChunksProps = {
    ...view,
    ...(visibleCount === undefined ? {} : { visibleCount }),
    ...rootProps,
  };
  return <>{renderRetrieval ? renderRetrieval(props, tool) : <RetrievalChunks {...props} />}</>;
}
