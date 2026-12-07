// Agent 计划消息的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ReactNode } from 'react';
import { AgentPlan, type DataMessageUIRenderProps, type UIPluginElementProps } from '../../../../public.js';
import { projectAgentPlanActivity } from './projection.js';
export interface AgentPlanMessageProps extends DataMessageUIRenderProps<unknown>, UIPluginElementProps {
  renderPlan?: (props: ComponentProps<typeof AgentPlan>) => ReactNode;
}
// 执行计划消息组件：解析活动数据（见 projection.ts）后交给 AgentPlan 展示。
export function CanonicalAgentPlanMessage({
  data,
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  renderPlan,
}: AgentPlanMessageProps) {
  const rootProps = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  const plan = projectAgentPlanActivity(data);
  if (plan === null) {
    return null;
  }
  return (
    <div data-agent-ui-composition-part='plan' {...rootProps}>
      {renderPlan ? renderPlan(plan) : <AgentPlan {...plan} />}
    </div>
  );
}
