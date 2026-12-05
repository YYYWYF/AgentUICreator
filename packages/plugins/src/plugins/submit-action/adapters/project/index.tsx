// 发送与停止的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { ConversationComposerCancel, ConversationComposerSend } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { ComponentProps } from 'react';
type Appearance = Pick<
  NonNullable<ComponentProps<typeof ConversationComposerSend>>,
  'className' | 'style' | 'disabled'
>;
export function ConversationSubmitActionPlugin({
  sendButtonProps,
  cancelButtonProps,
  className,
  style,
  disabled,
}: UIPluginComponentProps &
  Appearance & {
    sendButtonProps?: ComponentProps<typeof ConversationComposerSend>;
    cancelButtonProps?: ComponentProps<typeof ConversationComposerCancel>;
  }) {
  return (
    <>
      <ConversationComposerSend className={className} style={style} disabled={disabled} {...sendButtonProps} />
      <ConversationComposerCancel className={className} style={style} disabled={disabled} {...cancelButtonProps} />
    </>
  );
}
