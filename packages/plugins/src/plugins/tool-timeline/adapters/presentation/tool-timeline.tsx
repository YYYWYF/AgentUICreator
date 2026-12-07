// 工具时间线的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
'use client';
import { useState, type ComponentProps } from 'react';
import {
  FileSearchIcon,
  PenLineIcon,
  SearchIcon,
  TerminalIcon,
  ToolTimeline,
  WrenchIcon,
  formatPresentationMessage,
  projectToolTimeline,
  timelineToolKind,
  useLocale,
  useAuiState,
} from '../../../../plugin-support.js';
export interface ConversationToolTimelineProps extends Omit<ComponentProps<'div'>, 'children'> {
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  visibleSteps?: number;
}
// 时间线入口：连接当前调用分组与时间线展示组件。
export function InternalConversationToolTimeline({
  expanded,
  defaultExpanded = false,
  onExpandedChange,
  visibleSteps,
  ...elementProps
}: ConversationToolTimelineProps) {
  const messages = useLocale('toolTimeline');
  const parts = useAuiState((s) => s.message.parts);
  const tools = useAuiState((s) => s.tools.toolUIs);
  const projection = projectToolTimeline(parts, tools);
  const [open, setOpen] = useState(defaultExpanded);
  const effectiveOpen = expanded ?? open;
  const icons = {
    read: FileSearchIcon,
    edit: PenLineIcon,
    command: TerminalIcon,
    search: SearchIcon,
    tool: WrenchIcon,
  };
  const steps = projection.calls.map((call) => {
    const kind = timelineToolKind(call.toolName);
    return {
      id: call.toolCallId,
      chip: call.target,
      verb: kind === 'tool' ? call.toolName || messages.tool : messages[kind],
      icon: icons[kind],
    };
  });
  if (!projection.anchorId) {
    return null;
  }
  return (
    <div
      data-slot='agent-ui-tool-timeline'
      {...elementProps}
      className={['min-w-0 max-w-full', elementProps.className].filter(Boolean).join(' ')}
    >
      <ToolTimeline
        steps={steps}
        visibleSteps={visibleSteps ?? steps.length}
        streaming={projection.streaming}
        restingLabel={
          formatPresentationMessage(
            projection.stats.length === 1
              ? messages.summaryWithOneFile
              : projection.stats.length
                ? messages.summaryWithFiles
                : projection.calls.every((call) => call.status === 'complete')
                  ? messages.summary
                  : messages.pendingSummary,
            { count: steps.length, files: projection.stats.length },
          )
        }
        activeLabel={formatPresentationMessage(messages.active, { count: steps.length })}
        stats={projection.stats}
        open={effectiveOpen}
        onOpenChange={(value) => {
          setOpen(value);
          onExpandedChange?.(value);
        }}
      />
    </div>
  );
}

export { InternalConversationToolTimeline as ConversationToolTimeline };
