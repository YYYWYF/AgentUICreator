// 工具结果的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { ConversationToolResult, type ConversationToolFallbackRenderScope } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import { usePluginRenderScope } from '@za38.03/agent-ui-runtime/ui/runtime/plugins/index';
export function ConversationToolResultPlugin(_props: UIPluginComponentProps) {
  const scope = usePluginRenderScope<ConversationToolFallbackRenderScope>();
  return scope?.kind === 'conversation.tool-fallback' ? <ConversationToolResult {...scope.value.tool} /> : null;
}
