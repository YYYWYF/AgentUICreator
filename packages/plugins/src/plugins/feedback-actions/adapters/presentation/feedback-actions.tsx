// 消息评价的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import { type ComponentProps, type FC, type ReactNode } from 'react';
import {
  useLocale,
  ActionBarPrimitive,
  AuiIf,
  ThumbsDownIcon,
  ThumbsUpIcon,
  TooltipIconButton,
} from '../../../../plugin-support.js';
// “点赞 / 点踩”评价按钮组：会话开启反馈能力后显示，支持分别配置两个按钮的属性与图标。
export const CanonicalResponseFeedbackActions: FC<{
  likeButtonProps?: Partial<Omit<ComponentProps<typeof TooltipIconButton>, 'tooltip' | 'children'>> & {
    icon?: ReactNode;
  };
  dislikeButtonProps?: Partial<Omit<ComponentProps<typeof TooltipIconButton>, 'tooltip' | 'children'>> & {
    icon?: ReactNode;
  };
}> = ({ likeButtonProps, dislikeButtonProps }) => {
  const { icon: likeIcon, ...likeProps } = likeButtonProps ?? {};
  const { icon: dislikeIcon, ...dislikeProps } = dislikeButtonProps ?? {};
  const { helpful, notHelpful } = useLocale('conversationFeedback');
  return (
    <AuiIf condition={(s) => s.thread.capabilities.feedback}>
      <ActionBarPrimitive.FeedbackPositive asChild>
        <TooltipIconButton
          tooltip={helpful}
          aria-label={helpful}
          type='button'
          className='data-[submitted]:text-primary'
          {...likeProps}
        >
          {likeIcon ?? <ThumbsUpIcon />}
        </TooltipIconButton>
      </ActionBarPrimitive.FeedbackPositive>
      <ActionBarPrimitive.FeedbackNegative asChild>
        <TooltipIconButton
          tooltip={notHelpful}
          aria-label={notHelpful}
          type='button'
          className='data-[submitted]:text-primary'
          {...dislikeProps}
        >
          {dislikeIcon ?? <ThumbsDownIcon />}
        </TooltipIconButton>
      </ActionBarPrimitive.FeedbackNegative>
    </AuiIf>
  );
};

export { CanonicalResponseFeedbackActions as ConversationCanonicalResponseFeedbackActions };
