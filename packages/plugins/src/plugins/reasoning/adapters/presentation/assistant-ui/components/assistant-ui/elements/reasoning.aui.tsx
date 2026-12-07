// 将当前会话的思考内容接入折叠面板，并提供统一语言的标题。
'use client';

import { forwardRef, memo, useCallback, useRef } from 'react';
import {
  useScrollLock,
  useAuiState,
  type ReasoningMessagePartComponent,
  type ReasoningGroupComponent,
} from '@assistant-ui/react';
import { MarkdownText } from './markdown-text';
import {
  ANIMATION_DURATION,
  ReasoningRoot as ReasoningRootBase,
  ReasoningTrigger,
  ReasoningContent,
  ReasoningText,
  ReasoningFade,
  reasoningVariants,
  type ReasoningRootProps as BaseReasoningRootProps,
} from './reasoning';

export type ReasoningRootProps = Omit<BaseReasoningRootProps, 'onAnimationStart'>;

/** 展开或折叠动画期间锁定会话视口滚动的 ReasoningRoot。 */
const ReasoningRoot = forwardRef<HTMLDivElement, Omit<ReasoningRootProps, 'ref'>>(function ReasoningRoot(
  { streaming, ...props },
  ref,
) {
  const collapsibleRef = useRef<HTMLDivElement | null>(null);
  const lockScroll = useScrollLock(collapsibleRef, ANIMATION_DURATION);

  const composedRef = useCallback(
    (node: HTMLDivElement | null) => {
      collapsibleRef.current = node;
      if (typeof ref === 'function') {
        const cleanup: unknown = ref(node);
        if (typeof cleanup === 'function') {
          return () => {
            collapsibleRef.current = null;
            (cleanup as () => void)();
          };
        }
      } else if (ref) {
        (ref as { current: HTMLDivElement | null }).current = node;
      }
      return undefined;
    },
    [ref],
  );

  return (
    <ReasoningRootBase
      ref={composedRef}
      onAnimationStart={lockScroll}
      {...props}
      {...(streaming === undefined ? {} : { streaming })}
      data-agent-state={streaming ? 'running' : 'idle'}
    />
  );
});

const ReasoningImpl: ReasoningMessagePartComponent = () => <MarkdownText />;

const ReasoningGroupImpl: ReasoningGroupComponent = ({ children, startIndex, endIndex }) => {
  const isReasoningStreaming = useAuiState((s) => {
    if (s.message.status?.type !== 'running') return false;
    for (let index = startIndex; index <= endIndex; index++) {
      if (s.message.parts[index]?.status.type === 'running') return true;
    }
    return false;
  });

  return (
    <ReasoningRoot streaming={isReasoningStreaming}>
      <ReasoningTrigger active={isReasoningStreaming} />
      <ReasoningContent aria-busy={isReasoningStreaming}>
        <ReasoningText>{children}</ReasoningText>
      </ReasoningContent>
    </ReasoningRoot>
  );
};

const Reasoning = memo(ReasoningImpl) as unknown as ReasoningMessagePartComponent & {
  Root: typeof ReasoningRoot;
  Trigger: typeof ReasoningTrigger;
  Content: typeof ReasoningContent;
  Text: typeof ReasoningText;
  Fade: typeof ReasoningFade;
};

Reasoning.displayName = 'Reasoning';
Reasoning.Root = ReasoningRoot;
Reasoning.Trigger = ReasoningTrigger;
Reasoning.Content = ReasoningContent;
Reasoning.Text = ReasoningText;
Reasoning.Fade = ReasoningFade;

/**
 * @deprecated 此包装用于旧的 MessagePrimitive.Parts.components.ReasoningGroup。
 * 请改用 MessagePrimitive.GroupedParts，让 groupBy 返回 "group-reasoning"，
 * 并直接组合 ReasoningRoot、ReasoningTrigger、ReasoningContent 和 ReasoningText。
 * 可参考 thread.aui.tsx。
 */
const ReasoningGroup = memo(ReasoningGroupImpl);
ReasoningGroup.displayName = 'ReasoningGroup';

export {
  Reasoning,
  ReasoningGroup,
  ReasoningRoot,
  ReasoningTrigger,
  ReasoningContent,
  ReasoningText,
  ReasoningFade,
  reasoningVariants,
};
