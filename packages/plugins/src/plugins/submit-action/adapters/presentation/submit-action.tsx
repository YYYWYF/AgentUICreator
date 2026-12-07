// 发送与停止的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ArrowUpIcon,
  AuiIf,
  Button,
  cn,
  ComposerActions,
  SquareIcon,
  TooltipIconButton,
  useLocale,
  useAuiState,
  useOptionalAgent,
} from '../../../../plugin-support.js';
import { useComposer } from '../../../../composer-support.js';
export type ConversationComposerSendProps = Omit<ComponentProps<typeof TooltipIconButton>, 'tooltip' | 'children'> & {
  icon?: ReactNode;
} & {
  /** 指定本次发送（及后续续传）使用的独立后端地址，适合工作流按钮场景。 */
  endpoint?: string;
  onSendError?: ((error: Error) => void) | undefined;
};
export type ConversationComposerCancelProps = Omit<ComponentProps<typeof Button>, 'children'> & { icon?: ReactNode };
// 发送按钮总入口：未传 endpoint 时走当前会话默认发送，传了 endpoint 时走指定工作流地址。
export function ConversationComposerSend({ endpoint, onSendError, ...props }: ConversationComposerSendProps = {}) {
  return endpoint === undefined ? (
    <CurrentComposerSend {...props} />
  ) : (
    <WorkflowComposerSend {...props} endpoint={endpoint} onSendError={onSendError} />
  );
}
// 默认发送按钮：发送当前输入框内容。
function CurrentComposerSend({ icon, className, disabled, ...props }: ConversationComposerSendProps = {}) {
  const messages = useLocale('composer');
  const composer = useComposer();
  return (
    <AuiIf condition={(s) => !s.thread.isRunning}>
      <ComposerActions.Send
        asChild
        {...(disabled === undefined ? {} : { disabled })}
        onClick={(event) => {
          if (composer.awaitingReply) {
            event.preventDefault();
            composer.send();
          }
        }}
      >
        <TooltipIconButton
          tooltip={messages.send}
          side='bottom'
          type='button'
          variant='default'
          size='icon'
          aria-label={messages.send}
          {...props}
          className={cn('aui-composer-send size-7 rounded-full', className)}
        >
          {icon ?? <ArrowUpIcon className='aui-composer-send-icon size-4' />}
        </TooltipIconButton>
      </ComposerActions.Send>
    </AuiIf>
  );
}
// 指定工作流地址的发送按钮：在同一会话内切换到指定 endpoint 发送，失败时显示错误提示。
function WorkflowComposerSend({
  endpoint,
  onSendError,
  icon,
  disabled,
  onClick,
  ...props
}: ConversationComposerSendProps) {
  const host = useOptionalAgent();
  const empty = useAuiState((state) => state.composer.isEmpty);
  const running = useAuiState((state) => state.thread.isRunning);
  const canSend = useAuiState((state) => state.composer.canSend);
  const composer = useComposer();
  const unavailable = !host || running || !canSend;
  const messages = useLocale('composer');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  return (
    <>
      <TooltipIconButton
        {...props}
        tooltip={messages.send}
        aria-label={props['aria-label'] ?? messages.send}
        type='button'
        disabled={disabled || empty || sending || unavailable}
        onClick={(event) => {
          onClick?.(event);
          if (event.defaultPrevented || busy.current || unavailable) return;
          if (composer.awaitingReply) { composer.send(); return; }
          busy.current = true;
          setSending(true);
          setFailed(false);
          void host!
            .sendComposer({ endpoint })
            .catch((cause) => {
              setFailed(true);
              onSendError?.(cause instanceof Error ? cause : new Error(String(cause)));
            })
            .finally(() => {
              busy.current = false;
              setSending(false);
            });
        }}
      >
        {icon ?? <ArrowUpIcon className='aui-composer-send-icon size-4' />}
      </TooltipIconButton>
      {failed && <span role='alert'>{messages.agentSendFailed}</span>}
    </>
  );
}
// 停止生成 / 取消发送按钮：模型运行中或发送可取消时自动显示。
export function ConversationComposerCancel({ icon, className, ...props }: ConversationComposerCancelProps = {}) {
  const messages = useLocale('composer');
  const running = useAuiState((s) => s.thread.isRunning);
  return (
    <AuiIf condition={(s) => s.composer.canCancel}>
      <ComposerActions.Cancel asChild>
        <Button
          type='button'
          variant='default'
          size='icon'
          aria-label={running ? messages.stop : messages.cancelSend}
          {...props}
          className={cn('aui-composer-cancel size-7 rounded-full', className)}
        >
          {icon ?? <SquareIcon className='aui-composer-cancel-icon size-2.5 fill-current' />}
        </Button>
      </ComposerActions.Cancel>
    </AuiIf>
  );
}
export { ConversationComposerCancel as ComposerCancelAction, ConversationComposerSend as ComposerSendAction };
