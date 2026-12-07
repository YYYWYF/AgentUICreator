// 任务分组的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import type { ComponentProps, ReactNode } from 'react';
import { ConversationTaskGroup } from '../../../../public.js';
export type TaskGroupPluginProps = Partial<ComponentProps<typeof ConversationTaskGroup>> & {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderGroup?: (props: ComponentProps<typeof ConversationTaskGroup>) => ReactNode;
};
// 子任务分组组件：默认渲染任务卡片列表，传 renderGroup 可自定义整组排版。
export function CanonicalTaskGroupPlugin({ renderGroup, renderSlot: _, ...props }: TaskGroupPluginProps) {
  return renderGroup ? (
    renderGroup({ group: props.group, ...props })
  ) : (
    <ConversationTaskGroup group={props.group} {...props} />
  );
}
