// Lexical 富文本输入框的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationLexicalComposerInput,
  type ConversationLexicalComposerInputProps,
} from '@za38.03/agent-ui-plugins/lexical';
export function ConversationLexicalComposerInput(props: ConversationLexicalComposerInputProps) {
  return <CanonicalConversationLexicalComposerInput {...props} />;
}
