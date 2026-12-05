// 消息输入框的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { ConversationComposerPlugin as Composer } from '@za38.03/agent-ui-plugins/composer';
import type { ComponentProps } from 'react';
import { requestAdapter } from './request-adapter';

export function ConversationComposerPlugin(props: ComponentProps<typeof Composer>) {
  return <Composer {...props} requestAdapter={props.requestAdapter ?? requestAdapter} />;
}
