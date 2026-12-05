// 将Agent 计划消息渲染器绑定到指定消息类型，供插件 definition 注册。
import { CanonicalAgentPlanMessage, defineDataMessageUI } from '@za38.03/agent-ui-plugins';
export const agentPlanActivityMessageUI = defineDataMessageUI<unknown>({
  name: 'agui-activity/agent-plan',
  render: CanonicalAgentPlanMessage,
});
