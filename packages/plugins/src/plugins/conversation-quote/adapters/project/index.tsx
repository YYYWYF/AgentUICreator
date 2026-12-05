// 消息引用的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalConversationQuote, type ConversationQuotePluginProps } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
export function ConversationQuotePlugin(props: UIPluginComponentProps & ConversationQuotePluginProps) {
  return <CanonicalConversationQuote {...props} />;
}
