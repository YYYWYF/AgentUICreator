// 将工具结果的语义插槽接到通用工具卡片，支持应用层替换渲染。
import { ToolCallCard, type ToolCallCardProps } from './tool-call-card.js';
import { useStreamedToolResult } from '@za38.03/agent-ui-runtime/plugin-api';
export type {
  ToolCardPresentationProps,
  ToolApprovalClassNames,
  ToolApprovalStyles,
} from './tool-call-card.js';
export type { ToolResultContentProps } from './result/result-content.js';
export type { ToolResultPart, ToolResultSource } from './result/content.js';
export type {
  ToolCallRenderContext,
  ToolCallComponentProps,
  ToolResultComponents,
  ToolHeaderProps,
  ToolArgsProps,
  ToolApprovalProps,
  ApprovalCardProps,
  ToolResultProps,
  ToolErrorProps,
  ToolTextProps,
  ToolImageProps,
  ToolAudioProps,
  ToolVideoProps,
  ToolFileProps,
  ToolCallData,
  ToolCallMethods,
  ToolDefaultViews,
  ToolErrorRenderContext,
  ToolApprovalRenderContext,
  ToolApprovalRenderAction,
  ToolResultContext,
  ToolTextResultView,
  ToolMediaResultView,
} from './render-types.js';
/** 底层折叠容器导出，方便自定义工具卡片时复用默认折叠效果。 */
export {
  ToolFallbackRoot as ToolCallCardRoot,
  ToolFallbackContent as ToolCallCardContent,
} from './tool-card.js';
// 工具卡片公开属性：包含局部渲染器覆盖、折叠控制与仅结果模式（resultOnly）。
export interface ConversationToolResultProps extends ToolCallCardProps {
  /** 为 true 时只展示结果区域，隐藏折叠标题和参数区。 */
  resultOnly?: boolean;
}
// 通用工具卡片总入口：订阅流式工具状态，并交给 ToolCallCard 渲染。
export function ConversationToolResult(input: ConversationToolResultProps) {
  const props = useStreamedToolResult(input);
  return <ToolCallCard {...props} structuredResults />;
}
