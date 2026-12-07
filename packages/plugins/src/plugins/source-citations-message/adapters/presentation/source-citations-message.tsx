// 来源引用消息的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import { Fragment, type ComponentType, type ReactNode } from 'react';
import { cn } from '../../../../plugin-support.js';
import {
  ConversationSource,
  ConversationToolResult,
  type ConversationSourcePart,
  type ConversationToolCallProps,
  type UIPluginElementProps,
} from '../../../../public.js';
import { projectSourceCitationsResult } from './projection.js';
export interface SourceCitationsMessageProps extends ConversationToolCallProps, UIPluginElementProps {
  /** 完整透传来源属性（按链接或文档类型自动提示对应字段）。 */
  sourceProps?: (source: ConversationSourcePart, index: number) => ConversationSourcePart;
  renderSource?: (source: ConversationSourcePart, index: number, tool: ConversationToolCallProps) => ReactNode;
  renderSources?: (sources: readonly ConversationSourcePart[], tool: ConversationToolCallProps) => ReactNode;
  Fallback?: ComponentType<ConversationToolCallProps>;
}
// 来源引用消息组件：解析工具结果（见 projection.ts）后渲染来源列表。
export function CanonicalSourceCitationsMessage({
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  sourceProps,
  renderSource,
  renderSources,
  Fallback = ConversationToolResult,
  ...tool
}: SourceCitationsMessageProps) {
  const rootProps = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  const sources = projectSourceCitationsResult(tool.result);
  if (tool.status.type !== 'complete' || tool.isError === true || sources === null) {
    return <Fallback {...tool} />;
  }
  const configured = sources.map((source, index) => (sourceProps ? sourceProps(source, index) : source));
  const children = renderSources
    ? renderSources(configured, tool)
    : configured.map((source, index) => (
        <Fragment key={sources[index]!.id}>
          {renderSource ? renderSource(source, index, tool) : <ConversationSource {...source} />}
        </Fragment>
      ));
  return (
    <div
      {...rootProps}
      data-agent-ui-owned=''
      className={cn('mt-2 flex flex-wrap items-center gap-1.5', rootProps?.className)}
    >
      {children}
    </div>
  );
}
