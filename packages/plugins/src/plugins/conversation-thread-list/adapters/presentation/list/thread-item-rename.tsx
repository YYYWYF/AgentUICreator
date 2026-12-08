// 将重命名输入框接到当前会话，并展示统一语言的操作提示。
'use client';
import { useAui, useAuiState } from '@assistant-ui/react';
import { useEffect, useRef, useState } from 'react';
import { Input } from '../../../../../internal/adapters-generated/assistant-ui/components/ui/input.js';

export function ThreadRename({ label, maxLength, onDone }: {
  label: string;
  maxLength?: number | undefined;
  onDone: (restoreFocus: boolean) => void;
}) {
  const aui = useAui();
  const title = useAuiState((s) => s.threadListItem.title) ?? '';
  const [value, setValue] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const restoreFocus = useRef(false);
  useEffect(() => {
    inputRef.current?.select();
  }, []);
  const commit = () => {
    if (settled.current) return;
    settled.current = true;
    const focus = restoreFocus.current;
    const next = value.trim();
    if (!next || next === title) {
      onDone(focus);
      return;
    }
    Promise.resolve()
      .then(() => aui.threadListItem.rename(next))
      .then(
        () => onDone(focus),
        () => onDone(focus),
      );
  };
  return (
    <Input
      ref={inputRef}
      autoFocus
      data-slot='agent-ui-thread-rename-input'
      aria-label={label}
      value={value}
      maxLength={maxLength}
      className='h-7 min-w-0 flex-1 ps-2.5 pe-9 text-sm'
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          restoreFocus.current = true;
          event.currentTarget.blur();
        }
        if (event.key === 'Escape' && !settled.current) {
          event.preventDefault();
          event.stopPropagation();
          settled.current = true;
          onDone(true);
        }
      }}
    />
  );
}
