// 消息引用的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalConversationQuote, type ConversationQuotePluginProps } from '@za38.03/agent-ui-plugins';
export function ConversationQuotePlugin(props: ConversationQuotePluginProps) {
  return <CanonicalConversationQuote {...props} />;
}
