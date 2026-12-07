// 结合回复、思考与时间线状态，判断是否需要显示等待提示。
import { hasPendingToolAction, projectToolTimeline, type TimelinePart } from '../../../../plugin-support.js';
export interface ThinkingPresentationPolicy {
  readonly reasoningVisible: boolean;
  readonly timelineVisible: boolean;
}
// 等待提示展示策略：根据当前消息片段与工具运行状态，返回 thinking / working 或 null（隐藏）。
export function thinkingPresentation(
  parts: readonly TimelinePart[],
  status: string | undefined,
  policy: ThinkingPresentationPolicy,
  namedTools: Readonly<Record<string, readonly unknown[] | undefined>> = {},
): 'thinking' | 'working' | null {
  if (status !== 'running') {
    return null;
  }
  // 只要已经开始输出正式回答文本，就隐藏等待提示。
  if (parts.some((part) => part.type === 'text' && !!part.text)) {
    return null;
  }
  if (parts.some(hasPendingToolAction)) {
    return null;
  }
  const last = parts[parts.length - 1];
  if (last?.type === 'reasoning' && last.text && policy.reasoningVisible) {
    return null;
  }
  if (last && !['reasoning', 'tool-call', 'text'].includes(last.type)) {
    return null;
  }
  const timeline = projectToolTimeline(parts, namedTools);
  if (policy.timelineVisible && timeline.anchorId && timeline.streaming) {
    return null;
  }
  const runningTool = timeline.calls.some((call) => call.status === 'running');
  // 如果当前有自定义工具卡片或任务卡片正在运行，它们自带进度显示，无需重复提示。
  if (timeline.calls.some((call) => !call.summarized && call.status === 'running')) {
    return null;
  }
  return runningTool ? 'working' : 'thinking';
}
