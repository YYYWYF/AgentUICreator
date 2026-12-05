// 会话界面的组件入口：透传 props 给统一实现，项目定制可从这里组合。
import { CanonicalConversationSurfacePlugin, type ConversationSurfacePluginProps } from '@za38.03/agent-ui-plugins';
import './styles.css';
export function ConversationSurfacePlugin(props: ConversationSurfacePluginProps) {
  return <CanonicalConversationSurfacePlugin {...props} />;
}
