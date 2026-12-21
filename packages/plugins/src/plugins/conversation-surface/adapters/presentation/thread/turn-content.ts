// 只划分当前分支的展示内容，消息、Part 和操作目标仍归原来的 Runtime。
import type { AssistantState, PartState } from '@assistant-ui/react';
import { projectConversationTurns } from '../../../../../internal/conversation-turn.js';
import { hasPendingToolAction } from '../../../../../internal/tool-timeline-projection.js';
import type { ConversationMessageView } from '../../../../../public.js';
import { hasToolResultParts } from '../../../../tool-result/adapters/presentation/result/content.js';
import type { MessageSpeaker } from '../message-speaker.js';

type Messages = AssistantState['thread']['messages'];
type ToolUIs = AssistantState['tools']['toolUIs'];

export interface TurnPresentation {
  key: string;
  head: boolean;
  tail: boolean;
  hideBody: boolean;
  hiddenParts: ReadonlySet<number>;
  showIdentity: boolean;
  seconds: number | undefined;
}

const processTools = new Set([
  'task',
  'mock_agent_status',
  'run_ci_job',
  'ask_user_question',
  'search_docs',
  'web_search',
]);
const processData = new Set(['agui-activity/agent-plan', 'CONTEXT_CONTENT']);

function isProcess(part: PartState, tools: ToolUIs) {
  switch (part.type) {
    case 'reasoning':
      return true;
    case 'data':
      return processData.has(part.name);
    case 'tool-call':
      if (part.toolName === 'generate_file' || part.toolName === 'search_sources') return false;
      if (hasToolResultParts(part.result) && part.result.some((item) => item.type !== 'text')) return false;
      // 未知的独立业务卡片可能就是交付结果。
      return processTools.has(part.toolName) || !tools[part.toolName]?.[0]?.standalone;
    default:
      return false;
  }
}

function sameSpeaker(left: MessageSpeaker | undefined, right: MessageSpeaker | undefined) {
  return left?.id === right?.id && left?.name === right?.name && left?.avatarUrl === right?.avatarUrl;
}

function canFold(message: Messages[number], pending: ReadonlyMap<string, unknown>, live: boolean) {
  if (message.composer.isEditing) return false;
  if (message.status?.type !== 'complete' && !(live && message.status?.type === 'running')) return false;
  return message.parts.every((part) => {
    // START 时上一段思考可能仍为 running，首个正文增量到达后才切换状态。
    if (live && part.status.type === 'running' && (part.type === 'text' || part.type === 'reasoning')) return true;
    if (part.status.type !== 'complete') return false;
    if (part.type !== 'tool-call') return true;
    if (part.isError || part.isPreliminary || pending.has(part.toolCallId) || hasPendingToolAction(part)) return false;
    return !part.messages?.some((child) => child.role === 'assistant' && child.status.type !== 'complete');
  });
}

export function projectTurnContent(
  messages: Messages,
  views: readonly ConversationMessageView[],
  tools: ToolUIs,
  pending: ReadonlyMap<string, unknown>,
  fallback: MessageSpeaker | undefined,
  reasoningVisible: boolean,
  liveAnswerId: string | undefined,
) {
  const result = new Map<string, TurnPresentation>();
  const byId = new Map(messages.map((message) => [message.id, message]));
  const viewById = new Map(views.map((message) => [message.id, message]));
  turns: for (const turn of projectConversationTurns(views).values()) {
    const group = turn.assistantMessageIds.map((id) => byId.get(id)).filter((m): m is Messages[number] => !!m);
    const head = group[0];
    const tail = group.at(-1);
    if (
      !head ||
      !tail ||
      group.length !== turn.assistantMessageIds.length ||
      !group.every((message) => canFold(message, pending, message.id === liveAnswerId))
    )
      continue;

    // 从尾部向前保留同一位发言者连续的正文。文件、图表和未知业务卡片始终保留。
    // 有明确的最终回答标记时，无须等待首字或 RUN_FINISHED。结束后仍要求有真实正文。
    let answer = tail.id === liveAnswerId;
    let speaker = answer ? (viewById.get(tail.id)?.speaker ?? fallback) : undefined;
    let markedAnswer = false;
    let beforeAnswer = false;
    let hasProcess = false;
    const hidden = new Map<string, Set<number>>();
    for (const message of [...group].reverse()) {
      const view = viewById.get(message.id);
      const current = view?.speaker ?? fallback;
      const phase = view?.metadata.custom.phase;
      if (markedAnswer && phase !== 'final_answer') beforeAnswer = true;
      const indices = new Set<number>();
      hidden.set(message.id, indices);
      for (let j = message.parts.length - 1; j >= 0; j--) {
        const part = message.parts[j]!;
        // 专家切换事件随过程一起收起，避免在最终正文上方留下空的专家标题。
        if ((markedAnswer || phase === 'final_answer') && part.type === 'data' && part.name === 'speaker-selected') {
          indices.add(j);
          continue;
        }
        if (part.type === 'text') {
          if (!part.text.trim()) continue;
          if (phase === 'commentary') {
            if (!answer) continue turns;
            beforeAnswer = true;
          }
          if (!answer) {
            answer = true;
            speaker = current;
          }
          if (!sameSpeaker(speaker, current)) beforeAnswer = true;
          if (!beforeAnswer) continue;
        } else if (isProcess(part, tools)) {
          if (part.type === 'reasoning' && (!reasoningVisible || !part.text.trim())) {
            indices.add(j);
            continue;
          }
          // 有工具或进度但没有后续正文时，之前的文字可能只是一句进度说明。
          if (!answer) continue turns;
          beforeAnswer = true;
        } else continue;
        indices.add(j);
        hasProcess = true;
      }
      if (phase === 'final_answer' && answer) markedAnswer = true;
    }
    if (!answer || !hasProcess) continue;

    const start = head.role === 'assistant' ? head.metadata.timing?.streamStartTime : undefined;
    const end = tail.role === 'assistant' ? tail.metadata.timing : undefined;
    const elapsed =
      start !== undefined && end?.totalStreamTime !== undefined ? end.streamStartTime + end.totalStreamTime - start : 0;
    const key = JSON.stringify([turn.turnId, head.id, tail.id]);
    let previous: MessageSpeaker | undefined;
    for (const message of group) {
      const hiddenParts = hidden.get(message.id)!;
      const hideBody = message.parts.every(
        (part, index) => hiddenParts.has(index) || (part.type === 'text' && !part.text.trim()),
      );
      const current = viewById.get(message.id)?.speaker ?? fallback;
      result.set(message.id, {
        key,
        head: message === head,
        tail: message === tail,
        hiddenParts,
        hideBody,
        showIdentity: !hideBody && !sameSpeaker(previous, current),
        seconds: Number.isFinite(elapsed) && elapsed >= 1000 ? Math.round(elapsed / 1000) : undefined,
      });
      if (!hideBody) previous = current;
    }
  }
  return result;
}
