// 连接原生文本框与会话输入状态，透传输入、提交和组合输入事件。
import { useContext, useEffect, useImperativeHandle, useReducer, useState } from 'react';
import {
  ComposerInputHostContext,
  ComposerPrimitive,
  useAuiState,
  type ConversationComposerInputProps,
} from '../../../../composer-support.js';

// 默认多行文本框：接入会话输入状态、自动高度测量及组合输入事件。
export function ComposerTextareaInput(props: ConversationComposerInputProps = {}) {
  const host = useContext(ComposerInputHostContext);
  const loading = useAuiState((s) => s.thread.isLoading);
  const [input, setInput] = useState<HTMLTextAreaElement | null>(null);
  const [, remeasure] = useReducer((revision: number) => revision + 1, 0);
  useImperativeHandle<HTMLTextAreaElement | null, HTMLTextAreaElement | null>(
    props.ref,
    () => input,
    [input],
  );
  useEffect(() => {
    const view = input?.ownerDocument.defaultView;
    if (!input || !view || typeof view.ResizeObserver === 'undefined') return;
    let frame: number | undefined;
    const observer = new view.ResizeObserver((entries) => {
      const entry = entries[0];
      if (frame !== undefined) {
        view.cancelAnimationFrame(frame);
        frame = undefined;
      }
      if (!entry || entry.contentRect.width <= 0) return;
      // 容器缩放或面板折叠展开时，重新触发一次高度测量，避免自动增高失效。
      // 用下一帧异步触发，防止出现反复缩放循环或打断输入框聚焦。
      frame = view.requestAnimationFrame(() => {
        frame = undefined;
        remeasure();
      });
    });
    observer.observe(input);
    return () => {
      observer.disconnect();
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    };
  }, [input]);
  if (!host) {
    throw new Error('ComposerTextareaInput requires a canonical Composer input host.');
  }
  // 文本框样式：区分“编辑历史消息”和“底部提问输入框”两种外观。
  return (
    <ComposerPrimitive.Input
      placeholder={host.placeholder}
      className={
        host.variant === 'message-edit'
          ? 'aui-edit-composer-input text-foreground min-h-14 w-full bg-transparent px-4 pt-3 pb-1 text-base outline-none'
          : 'aui-composer-input caret-primary placeholder:text-muted-foreground/60 max-h-48 min-h-10 w-full bg-transparent px-2.5 py-1 text-base leading-6 outline-none'
      }
      rows={1}
      autoFocus={host.autoFocus}
      enterKeyHint='send'
      aria-label={host.inputAriaLabel}
      {...props}
      ref={setInput}
      disabled={loading || props.disabled}
    />
  );
}
