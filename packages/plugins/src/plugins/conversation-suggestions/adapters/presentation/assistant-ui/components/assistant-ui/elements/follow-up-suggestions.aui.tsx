// 回复后的“追问建议”横向栏：读取当前会话推荐的下一轮问题，支持横向滚动与左右渐隐提示。
'use client';

import { AuiIf, useAuiState } from '@assistant-ui/react';
import { ConversationSuggestion } from '@za38.03/agent-ui-plugins';
import { useCallback, useEffect, useRef, useState, type FC } from 'react';

// 横向滚动建议条：处理胶囊排列、左右溢出渐隐遮罩与滚动位置。
const FollowupSuggestionsRow: FC = () => {
  const suggestions = useAuiState((s) => s.thread.suggestions);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rtlRef = useRef<boolean | null>(null);
  const [fades, setFades] = useState({ left: false, right: false });

  const updateFades = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    // 兼容 RTL（从右到左）语言下的 scrollLeft 负值，统一换算为左右两侧实际溢出宽度。
    const fromStart = Math.abs(el.scrollLeft);
    // 排版方向不会在滚动中变化，只读取一次 getComputedStyle 避免滚动时重复触发布局计算。
    const rtl = (rtlRef.current ??= getComputedStyle(el).direction === 'rtl');
    const [left, right] = rtl ? [maxScroll - fromStart, fromStart] : [fromStart, maxScroll - fromStart];
    setFades((prev) => {
      const next = { left: left > 1, right: right > 1 };
      return prev.left === next.left && prev.right === next.right ? prev : next;
    });
  }, []);

  useEffect(() => {
    updateFades();
    const el = scrollRef.current;
    if (!el?.firstElementChild) return undefined;
    const observer = new ResizeObserver(updateFades);
    observer.observe(el);
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [updateFades]);

  const maskImage = `linear-gradient(to right, ${
    fades.left ? 'transparent, black 2rem' : 'black'
  }, ${fades.right ? 'black calc(100% - 2rem), transparent' : 'black'})`;

  return (
    <div
      ref={scrollRef}
      onScroll={updateFades}
      // 用 py-1/-my-1 给按钮聚焦外框留出上下空间，避免被横向滚动容器裁切，同时不改变外层高度。
      className='aui-thread-followup-suggestions -my-1 w-full [scrollbar-width:none] overflow-x-auto py-1 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden'
      style={{ maskImage, WebkitMaskImage: maskImage }}
    >
      <div data-agent-ui-owned='' className='mx-auto flex min-h-8 w-max items-center gap-2 px-0.5'>
        {suggestions.map((suggestion, idx) => (
          <ConversationSuggestion
            key={idx}
            className='aui-thread-followup-suggestion border-foreground/10 hover:bg-foreground/[0.03] hover:border-foreground/25 rounded-md border px-2.5 py-1 text-sm whitespace-nowrap transition-colors ease-in motion-reduce:transition-none'
            prompt={suggestion.prompt}
            requestItem={{ prompt: suggestion.prompt, title: suggestion.title, label: suggestion.label }}
            send
          >
            {suggestion.title ?? suggestion.prompt}
            {suggestion.label && (
              <span className='aui-thread-followup-suggestion-label text-muted-foreground ms-1'>
                {suggestion.label}
              </span>
            )}
          </ConversationSuggestion>
        ))}
      </div>
    </div>
  );
};

// 追问建议总入口：模型回复完成后自动显示推荐问题列表。
export const ThreadFollowupSuggestions: FC = () => (
  <AuiIf condition={(s) => !s.thread.isEmpty && !s.thread.isRunning && s.thread.suggestions.length > 0}>
    <FollowupSuggestionsRow />
  </AuiIf>
);
