// 思考过程的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ReactNode } from 'react';
import {
  ReasoningContent as InternalReasoningContent,
  ReasoningRoot as InternalReasoningRoot,
  ReasoningText as InternalReasoningText,
  ReasoningTrigger as InternalReasoningTrigger,
} from '../../../../plugin-support.js';
import type { ConversationMessagePartGroup } from '../../../../public.js';
export interface ConversationCanonicalReasoningGroupProps
  extends Omit<
    ComponentProps<typeof InternalReasoningRoot>,
    'children' | 'open' | 'defaultOpen' | 'onOpenChange' | 'streaming' | 'onAnimationStart'
  > {
  group: ConversationMessagePartGroup;
  children?: ReactNode;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  buttonProps?: Omit<ComponentProps<typeof InternalReasoningTrigger>, 'active' | 'duration' | 'children'>;
  contentProps?: Omit<ComponentProps<typeof InternalReasoningContent>, 'children'>;
  textProps?: Omit<ComponentProps<typeof InternalReasoningText>, 'children'>;
}
// 思考展示入口：接入当前思考分组，并透传折叠组件属性。
export function ConversationCanonicalReasoningGroup({
  group,
  children,
  expanded,
  defaultExpanded,
  onExpandedChange,
  buttonProps,
  contentProps,
  textProps,
  ...rootProps
}: ConversationCanonicalReasoningGroupProps) {
  const running = group.status.type === 'running';
  return (
    <InternalReasoningRoot
      className='mb-0'
      {...rootProps}
      streaming={running}
      {...(expanded === undefined ? {} : { open: expanded })}
      {...(defaultExpanded === undefined ? {} : { defaultOpen: defaultExpanded })}
      {...(onExpandedChange === undefined ? {} : { onOpenChange: onExpandedChange })}
    >
      <InternalReasoningTrigger {...buttonProps} active={running} />
      <InternalReasoningContent aria-busy={running} {...contentProps}>
        <InternalReasoningText {...textProps}>{children}</InternalReasoningText>
      </InternalReasoningContent>
    </InternalReasoningRoot>
  );
}
