// 展示工具参数、结果和错误，并为未知数据提供可读的兜底格式。
'use client';

import { TextMessagePartProvider } from '@assistant-ui/react';
import { useLocale, cn, type ToolCallMessagePartStatus } from '../../../../plugin-support.js';
import { ConversationMarkdownText } from '../../../../public.js';

// 工具调用入参展示区。
export function ToolFallbackArgs({
  argsText,
  className,
  ...props
}: React.ComponentProps<'div'> & {
  argsText?: string;
}) {
  if (!argsText) {
    return null;
  }

  return (
    <div data-slot='tool-fallback-args' className={cn('aui-tool-fallback-args', className)} {...props}>
      <pre className='aui-tool-fallback-args-value bg-muted/50 text-foreground/90 rounded-md p-2.5 text-xs break-words whitespace-pre-wrap'>
        {argsText}
      </pre>
    </div>
  );
}

export const formatUnknownValue = (value: unknown, space?: number): string => {
  if (typeof value === 'string') {
    return value;
  }

  try {
    if (value instanceof Error) {
      return String(value);
    }

    const json = JSON.stringify(value, null, space);
    if (json !== undefined) {
      return json;
    }
  } catch {}

  try {
    return String(value);
  } catch {
    return '[Unserializable value]';
  }
};

// 正文渲染器从当前消息片段读取文本，仅在结果内部提供对应的文本片段。
export function ToolResultMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div
      data-agent-ui-owned=''
      className={cn(
        'min-w-0 max-w-full break-words text-sm',
        '[&_.aui-md-table-wrapper]:overflow-x-auto [&_.aui-md-table]:whitespace-nowrap',
        className,
      )}
    >
      <TextMessagePartProvider text={text}>
        <ConversationMarkdownText />
      </TextMessagePartProvider>
    </div>
  );
}

// 字符串复用正文 Markdown，其他原始结果保留缩进 JSON 展示。
export function ToolFallbackResult({
  result,
  className,
  ...props
}: React.ComponentProps<'div'> & {
  result?: unknown;
}) {
  const messages = useLocale('toolPresentation');
  if (result === undefined) {
    return null;
  }

  return (
    <div data-slot='tool-fallback-result' className={cn('aui-tool-fallback-result', className)} {...props}>
      <p className='aui-tool-fallback-result-header text-muted-foreground text-xs font-medium'>{messages.result}</p>
      {typeof result === 'string' ? (
        <ToolResultMarkdown text={result} className='aui-tool-fallback-result-content bg-muted/50 mt-1 rounded-md p-2.5' />
      ) : (
        <pre className='aui-tool-fallback-result-content bg-muted/50 text-foreground/90 mt-1 rounded-md p-2.5 text-xs break-words whitespace-pre-wrap'>
          {formatUnknownValue(result, 2)}
        </pre>
      )}
    </div>
  );
}

// 工具报错与取消原因展示区。
export function ToolFallbackError({
  status,
  className,
  ...props
}: React.ComponentProps<'div'> & {
  status?: ToolCallMessagePartStatus;
}) {
  const messages = useLocale('toolPresentation');
  if (status?.type !== 'incomplete') {
    return null;
  }

  const error = status.error;
  const errorText = error === undefined || error === null ? null : formatUnknownValue(error);

  if (!errorText) {
    return null;
  }

  const isCancelled = status.reason === 'cancelled';
  const headerText = isCancelled ? messages.cancelReason : messages.error;

  const defaultView = (
    <div data-slot='tool-fallback-error' className={cn('aui-tool-fallback-error', className)} {...props}>
      <p className='aui-tool-fallback-error-header text-muted-foreground font-semibold'>{headerText}</p>
      <p className='aui-tool-fallback-error-reason text-muted-foreground break-words whitespace-pre-line'>
        {errorText}
      </p>
    </div>
  );
  return defaultView;
}
