// 把助手消息的思考、工具和任务分组接到可替换的展示组件。
'use client';

import { isTaskPart } from '../../../../../internal/adapters-generated/assistant-ui/components/assistant-ui/elements/task-card.aui.js';
import { ConversationCanonicalToolGroup } from '../../../../tool-group/adapters/presentation/tool-group.js';
import { groupPartByType, useAuiState } from '@assistant-ui/react';
import { type FC, type PropsWithChildren } from 'react';
import { hasPendingToolAction, missingHistoryTaskName } from '../../../../../internal/tool-timeline-projection.js';
import { useConversationCommandDecisions } from '../../../../../internal/conversation-command-decisions.js';
import { type ThreadGroupPart, type ThreadComponents } from './thread-context.js';

const groupByPresentation = groupPartByType({
  reasoning: ['group-chainOfThought', 'group-reasoning'],
  'tool-call': ['group-chainOfThought', 'group-tool'],
  'standalone-tool-call': [],
});

export type ThreadGroupKey = 'group-chainOfThought' | 'group-reasoning' | 'group-tool' | 'group-task';

export function messageGroupBy(
  part: Parameters<typeof groupByPresentation>[0],
  context?: Parameters<typeof groupByPresentation>[1],
): readonly ThreadGroupKey[] {
  if (
    part.type === 'tool-call' &&
    part.toolName === 'present' &&
    part.toolCallId.startsWith('a2ui:') &&
    context?.toolUIs?.present?.length &&
    typeof part.artifact === 'object' &&
    part.artifact !== null &&
    'a2ui' in part.artifact &&
    Array.isArray(part.artifact.a2ui)
  )
    return [];
  return groupByPresentation(part, context);
}

export const TASK_GROUP_PATH: readonly ThreadGroupKey[] = ['group-chainOfThought', 'group-task'];

export const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context);
  return part.type === 'tool-call' && path.length > 0 && !context?.toolUIs?.[part.toolName]?.length &&
    (isTaskPart(part) || missingHistoryTaskName(part) !== undefined)
    ? TASK_GROUP_PATH
    : path;
};

export const ToolGroupHost: FC<
  PropsWithChildren<{
    group: ThreadGroupPart;
    Component: ThreadComponents['ToolGroup'];
  }>
> = ({ group, Component, children }) => {
  const parts = useAuiState((s) => s.message.parts);
  const commandDecisions = useConversationCommandDecisions();
  const toolGroup = {
    ...group,
    type: 'group-tool' as const,
    requiresAction: group.indices.some((index) => {
      const tool = parts[index];
      return tool?.type === 'tool-call' && (hasPendingToolAction(tool) || commandDecisions.has(tool.toolCallId));
    }),
  };
  return Component ? (
    <Component group={toolGroup}>{children}</Component>
  ) : (
    <ConversationCanonicalToolGroup group={toolGroup}>{children}</ConversationCanonicalToolGroup>
  );
};
