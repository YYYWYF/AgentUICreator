// Lexical 消息编辑框的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationLexicalEditComposer,
  type ConversationLexicalEditComposerProps,
} from '@za38.03/agent-ui-plugins/lexical';
export function ConversationLexicalEditComposer(props: ConversationLexicalEditComposerProps) {
  return <CanonicalConversationLexicalEditComposer {...props} />;
}
