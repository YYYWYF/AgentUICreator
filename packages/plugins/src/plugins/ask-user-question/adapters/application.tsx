// 用户问答的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { AskUserQuestionPlugin as Implementation } from '@za38.03/agent-ui-plugins/ask-user-question';
import type { ComponentProps } from 'react';

export function AskUserQuestionPlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props} />;
}
