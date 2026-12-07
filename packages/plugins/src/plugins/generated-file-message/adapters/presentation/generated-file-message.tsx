// 生成文件消息的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import {
  ConversationFile,
  ConversationToolResult,
  type ConversationToolCallProps,
  type UIPluginElementProps,
} from '../../../../public.js';
import { projectGeneratedFileResult } from './projection.js';
export interface GeneratedFileMessageProps extends ConversationToolCallProps, UIPluginElementProps {
  renderFile?: (props: ComponentProps<typeof ConversationFile>, tool: ConversationToolCallProps) => ReactNode;
  Fallback?: ComponentType<ConversationToolCallProps>;
}
// 生成文件消息组件：解析文件信息（见 projection.ts）后展示文件卡片、预览与下载按钮。
export function CanonicalGeneratedFileMessage({
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  renderFile,
  Fallback = ConversationToolResult,
  ...tool
}: GeneratedFileMessageProps) {
  const rootProps = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  const file = projectGeneratedFileResult(tool.result);
  if (tool.status.type !== 'complete' || tool.isError === true || file === null) {
    return <Fallback {...tool} />;
  }
  const props: ComponentProps<typeof ConversationFile> = {
    filename: file.filename,
    mimeType: file.mimeType,
    data: file.url,
    sourceType: 'url',
  };
  return <div {...rootProps}>{renderFile ? renderFile(props, tool) : <ConversationFile {...props} />}</div>;
}
