// 提及菜单的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationMentionTrigger,
  type ConversationMentionTriggerPluginProps,
} from '@za38.03/agent-ui-plugins';
export function ConversationMentionTrigger(props: ConversationMentionTriggerPluginProps) {
  return <CanonicalConversationMentionTrigger {...props} />;
}
