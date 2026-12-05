// 会话命令来源的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationCommandSourcePlugin,
  type ConversationCommandSourcePluginProps,
} from '@za38.03/agent-ui-plugins';
export function ConversationCommandSourcePlugin(props: ConversationCommandSourcePluginProps) {
  return <CanonicalConversationCommandSourcePlugin {...props} />;
}
