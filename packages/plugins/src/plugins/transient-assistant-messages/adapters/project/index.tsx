// 临时助手消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import {
  ConversationTransientMessages,
  type ConversationTransientMessagesRenderScope,
} from '@za38.03/agent-ui-plugins';
import { usePluginRenderScope } from '@za38.03/agent-ui-runtime/ui/runtime/plugins/index';
export function TransientAssistantMessagesPlugin() {
  const scope = usePluginRenderScope<ConversationTransientMessagesRenderScope>();
  return scope?.kind === 'conversation.transient-messages' ? <ConversationTransientMessages {...scope.value} /> : null;
}
