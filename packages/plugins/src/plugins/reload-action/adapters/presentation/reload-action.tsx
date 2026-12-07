// 重新生成的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import { type ComponentProps, type FC, type ReactNode } from 'react';
import {
  RefreshCwIcon,
  TooltipIconButton,
  useLocale,
  useAssistantResponseRuntime,
} from '../../../../plugin-support.js';
export type CanonicalResponseReloadActionProps = Omit<
  ComponentProps<typeof TooltipIconButton>,
  'tooltip' | 'children'
> & { icon?: ReactNode };
// “重新生成”按钮：重新请求当前回复，不可重试时自动禁用。
export const CanonicalResponseReloadAction: FC<CanonicalResponseReloadActionProps> = ({
  icon,
  onClick,
  disabled: disabledProp,
  ...buttonProps
}) => {
  const localeMessages = useLocale();
  const response = useAssistantResponseRuntime();
  const canReload = useAssistantResponseRuntime(snapshot => snapshot.canReload);
  return (
    <TooltipIconButton
      {...buttonProps}
      tooltip={localeMessages.common.refresh}
      type='button'
      disabled={!canReload || disabledProp}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && canReload && !disabledProp) {
          response.reload();
        }
      }}
    >
      {icon ?? <RefreshCwIcon />}
    </TooltipIconButton>
  );
};

export { CanonicalResponseReloadAction as ConversationCanonicalResponseReloadAction };
