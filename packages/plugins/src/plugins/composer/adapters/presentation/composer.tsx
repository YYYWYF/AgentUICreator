// 消息输入框的实现：组合输入区、附件与操作区；通过 props 替换各区域。
'use client';

import {
  type ConversationComposerDropzoneProps,
  type ConversationComposerInputProps,
  type ConversationComposerRootProps,
  ComposerAttachments,
  ComposerHostConfigContext,
  ComposerInputHostContext,
  ComposerPrimitive,
  useLocale,
  useAuiEvent,
  useComposer,
  type ComposerRequestAdapter,
} from '../../../../composer-support.js';

import { useContext, useState, type FC, type ReactNode } from 'react';

import { ComposerTextareaInput } from './textarea.js';
import { useComposerRequestAdapter } from '../../../../internal/composer-request-adapter.js';

// 附件上传失败提示：在附件添加失败时显示错误，重新添加、发送或切换会话后自动清空。
function ComposerAttachmentError() {
  const messages = useLocale();
  const [error, setError] = useState<string | null>(null);
  useAuiEvent('composer.attachmentAddError', (event) => {
    if (event.messageId !== undefined) {
      return;
    }
    setError(
      event.reason === 'no-adapter'
        ? messages.attachments.unavailable
        : event.reason === 'not-accepted'
          ? messages.serviceAdapters.fileTypeRejected
          : event.message || messages.attachments.uploadFailed,
    );
  });
  useAuiEvent('composer.attachmentAdd', () => setError(null));
  useAuiEvent('composer.send', () => setError(null));
  useAuiEvent('threads.selectionChanged', () => setError(null));
  return error === null ? null : (
    <p
      data-agent-ui-owned=''
      data-slot='aui_composer-attachment-error'
      role='alert'
      className='text-destructive text-sm'
    >
      {error}
    </p>
  );
}

// 输入框配置项：控制输入行数、字数上限、回车发送行为、附件区域与底部操作栏。
export interface CanonicalComposerProps extends Omit<ConversationComposerRootProps, 'children'> {
  /** 发送前的自定义请求组装；返回的 forwardedProps 会替换全部默认透传字段。 */
  requestAdapter?: ComposerRequestAdapter | undefined;
  /** 输入框默认显示行数。 */
  rows?: ConversationComposerInputProps['rows'];
  /** 允许输入的最大字数。 */
  maxLength?: ConversationComposerInputProps['maxLength'];
  /** 回车行为：提交发送或换行。 */
  submitMode?: ConversationComposerInputProps['submitMode'];
  /** 透传给原生文本框的属性与事件（rows、maxLength 等常用项请直接用上面的独立属性）。 */
  inputProps?: Omit<
    ConversationComposerInputProps,
    'rows' | 'maxLength' | 'submitMode' | 'autoFocus' | 'children' | 'value' | 'defaultValue'
  >;
  /** 拖拽上传区域的属性与事件。 */
  dropzoneProps?: Omit<ConversationComposerDropzoneProps, 'children'>;
  /** 自定义草稿附件展示区；不传用默认样式，传 null 则隐藏。 */
  attachments?: ReactNode;
  autoFocus?: boolean | undefined;
  placeholder: string;
  inputAriaLabel: string;
  /** 输入触发浮层，如 @ 提及菜单、/ 斜杠命令菜单。 */
  triggers?: ReactNode;
  /** 输入框上方扩展区，如引用消息预览、已选技能标签。 */
  beforeInput?: ReactNode;
  /** 自定义文本输入组件；不传时使用默认的多行文本框。 */
  input?: ReactNode;
  /** 底部左侧按钮区，如上传附件、语音输入按钮。 */
  leadingActions?: ReactNode;
  /** 底部右侧扩展按钮区（位于发送按钮左侧）。 */
  trailingActions?: ReactNode;
  /** 发送 / 停止生成按钮。 */
  submitAction?: ReactNode;
}

// 输入框主体：按触发菜单、附件区、上方扩展区、主输入区和底部工具栏依次排列。
export const CanonicalComposer: FC<CanonicalComposerProps> = ({
  requestAdapter,
  rows,
  maxLength,
  submitMode,
  inputProps,
  dropzoneProps,
  attachments,
  autoFocus,
  placeholder,
  inputAriaLabel,
  triggers,
  beforeInput,
  input,
  leadingActions,
  trailingActions,
  submitAction,
  ...rootProps
}) => {
  // 请求映射接入当前输入框，发送时再读取各插件提交的数据。
  useComposerRequestAdapter(requestAdapter);
  const resolvedInputProps = {
    ...inputProps,
    ...(rows === undefined ? {} : { rows }),
    ...(maxLength === undefined ? {} : { maxLength }),
    ...(submitMode === undefined ? {} : { submitMode }),
  };
  // 未显式指定自动聚焦时，沿用宿主配置，避免嵌入页面意外抢焦点。
  const inheritedHostConfig = useContext(ComposerHostConfigContext);
  const resolvedAutoFocus = autoFocus ?? inheritedHostConfig.autoFocus;
  const composer = useComposer();

  return (
    <ComposerPrimitive.Unstable_TriggerPopoverRoot>
      <ComposerPrimitive.Root
        {...rootProps}
        className={['aui-composer-root relative flex w-full flex-col', rootProps.className].filter(Boolean).join(' ')}
        onSubmit={(event) => {
          rootProps?.onSubmit?.(event);
          if (composer.awaitingReply) {
            event.preventDefault();
            composer.send();
          }
        }}
      >
        {/* 输入触发浮层（如 @ 提及、/ 斜杠命令） */}
        {triggers}
        {/* 输入框外层卡片与拖拽上传区域 */}
        <ComposerPrimitive.AttachmentDropzone asChild {...dropzoneProps}>
          <div
            data-agent-ui-owned=''
            data-slot='aui_composer-shell'
            className='border-border/60 data-[dragging=true]:border-ring focus-within:border-border dark:border-muted-foreground/15 dark:focus-within:border-muted-foreground/30 flex w-full cursor-text flex-col gap-2 rounded-(--composer-radius) border bg-(--composer-bg) p-(--composer-padding) transition-[border-color] data-[dragging=true]:border-dashed data-[dragging=true]:bg-accent data-[dragging=true]:bg-[color-mix(in_oklab,var(--color-accent)_50%,var(--color-background))]'
          >
            {/* 1. 草稿附件列表与上传失败提示 */}
            {attachments === undefined ? <ComposerAttachments /> : attachments}
            <ComposerAttachmentError />
            {/* 2. 输入框上方扩展区（如引用预览、已选技能） */}
            <div data-agent-ui-owned='' data-slot='aui_composer-before-input' className='empty:hidden'>
              {beforeInput}
            </div>
            {/* 3. 主文本输入区：等待模型回复时拦截主输入框回车，不影响其他按钮的键盘操作 */}
            <ComposerInputHostContext.Provider
              value={{ variant: 'primary', placeholder, inputAriaLabel, autoFocus: resolvedAutoFocus }}
            >
              <div
                data-agent-ui-owned=''
                data-slot='aui_composer-input'
                className='min-w-0'
                onKeyDownCapture={(event) => {
                  // 只拦截主输入框回车，不影响同级其他按钮的键盘事件。
                  if (
                    composer.awaitingReply &&
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing &&
                    event.nativeEvent.keyCode !== 229
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    composer.send();
                  }
                }}
              >
                {input ?? <ComposerTextareaInput {...resolvedInputProps} />}
              </div>
            </ComposerInputHostContext.Provider>
            {/* 4. 底部工具栏：左侧快捷操作，右侧扩展操作与发送/停止按钮 */}
            <div
              data-slot='aui_composer-actions'
              className='aui-composer-action-wrapper relative flex items-center justify-between'
            >
              <div
                data-agent-ui-owned=''
                data-slot='aui_composer-leading-actions'
                className='flex items-center gap-1.5'
              >
                {leadingActions}
              </div>
              <div
                data-agent-ui-owned=''
                data-slot='aui_composer-trailing-actions'
                className='flex items-center gap-1.5'
              >
                {trailingActions}
                {submitAction}
              </div>
            </div>
          </div>
        </ComposerPrimitive.AttachmentDropzone>
      </ComposerPrimitive.Root>
    </ComposerPrimitive.Unstable_TriggerPopoverRoot>
  );
};

export type ConversationCanonicalComposerProps = Omit<
  CanonicalComposerProps,
  'placeholder' | 'inputAriaLabel'
>;

export function ConversationCanonicalComposer(props: ConversationCanonicalComposerProps) {
  const labels = useLocale('composer');
  return (
    <CanonicalComposer {...props} placeholder={labels.placeholder} inputAriaLabel={labels.input} />
  );
}
export { ComposerTextareaInput as ConversationComposerTextareaInput } from './textarea.js';
