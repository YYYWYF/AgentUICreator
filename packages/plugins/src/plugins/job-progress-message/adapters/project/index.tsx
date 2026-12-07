// 任务进度消息的项目入口：优先在这里调整 props 或子组件，业务配置保留在项目中。
import { CanonicalJobProgressMessage, type ConversationToolCallProps } from '@za38.03/agent-ui-plugins';
import { useAgentRuntime } from '@za38.03/agent-ui-runtime/ui/runtime/context/index';
/** 宿主绑定的兼容入口；状态和操作继续由现有运行时管理。 */
export function MockRunCiJobToolUI(props: ConversationToolCallProps) {
  const state = useAgentRuntime<unknown, unknown>(snapshot => snapshot.state);
  const { abortRun } = useAgentRuntime();
  return <CanonicalJobProgressMessage {...props} state={state} abortRun={abortRun} />;
}
