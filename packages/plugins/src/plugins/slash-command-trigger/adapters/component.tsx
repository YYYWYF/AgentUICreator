// 斜杠命令菜单的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationSlashCommandTrigger,
  type ConversationSlashCommandTriggerProps,
} from '@za38.03/agent-ui-plugins';
export function ConversationSlashCommandTrigger(props: ConversationSlashCommandTriggerProps) {
  return <CanonicalConversationSlashCommandTrigger {...props} />;
}
