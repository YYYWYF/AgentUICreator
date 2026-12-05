// 历史会话列表的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationThreadList,
  CanonicalConversationThreadListRailAction,
  type ConversationThreadListPluginProps,
  type ConversationThreadListRailActionProps,
} from '@za38.03/agent-ui-plugins';
import './styles.css';
export function ConversationThreadListPlugin(props: ConversationThreadListPluginProps) {
  return <CanonicalConversationThreadList {...props} />;
}
export function ConversationThreadListRailAction(props: ConversationThreadListRailActionProps) {
  return <CanonicalConversationThreadListRailAction {...props} />;
}
