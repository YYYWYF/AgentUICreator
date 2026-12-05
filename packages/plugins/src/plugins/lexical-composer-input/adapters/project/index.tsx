// Lexical 富文本输入框的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import { CanonicalConversationLexicalComposerInput as Implementation } from '@za38.03/agent-ui-plugins/lexical';
import type { ComponentProps } from 'react';
export function ConversationLexicalComposerInput(
  props: ComponentProps<typeof Implementation> & Partial<UIPluginComponentProps>,
) {
  return <Implementation {...props} />;
}
