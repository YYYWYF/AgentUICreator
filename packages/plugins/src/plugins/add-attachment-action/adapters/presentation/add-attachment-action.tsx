// 添加附件的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import type { ComponentProps, ReactNode } from 'react';
import { ComposerActions, PlusIcon, TooltipIconButton, useLocale } from '../../../../plugin-support.js';
import { useComposer } from '../../../../composer-support.js';
// “添加附件”按钮可配置项：可换图标、传原生按钮属性，或用 multiple 控制是否支持多选文件。
export type ConversationComposerAddAttachmentProps = Omit<
  ComponentProps<typeof TooltipIconButton>,
  'tooltip' | 'children'
> & { icon?: ReactNode } & {
  multiple?: boolean;
};
// “添加附件”图标按钮：接入输入框附件上传能力，会话未启用附件时自动隐藏。
export function ConversationComposerAddAttachment({
  multiple,
  icon,
  ...props
}: ConversationComposerAddAttachmentProps = {}) {
  const messages = useLocale('composer');
  const attachmentsEnabled = useComposer(state => state.attachmentsEnabled);
  if (!attachmentsEnabled) return null;
  return (
    <ComposerActions.AddAttachment
      multiple={multiple}
      render={
        <TooltipIconButton
          tooltip={messages.addAttachment}
          side='bottom'
          variant='ghost'
          size='icon'
          data-slot='agent-ui-composer-tool'
          className='aui-composer-add-attachment text-muted-foreground hover:text-foreground hover:bg-muted-foreground/15 dark:border-muted-foreground/15 dark:hover:bg-muted-foreground/30 size-7 rounded-full active:scale-[0.96] motion-reduce:transition-none'
          aria-label={messages.addAttachment}
          {...props}
        />
      }
    >
      {icon ?? <PlusIcon data-slot='agent-ui-composer-tool-icon' className='aui-attachment-add-icon size-4' />}
    </ComposerActions.AddAttachment>
  );
}
export { ConversationComposerAddAttachment as ComposerAddAttachmentAction };
