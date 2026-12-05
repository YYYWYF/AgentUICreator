// 会话数据源的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import {
  CanonicalConversationDataSourcePlugin,
  type ConversationDataSourcePluginProps,
} from '@za38.03/agent-ui-plugins';
export function ConversationDataSourcePlugin(props: ConversationDataSourcePluginProps) {
  return <CanonicalConversationDataSourcePlugin {...props} />;
}
