// 把工具传入的问题接到问答界面，并将用户回答交回当前工具调用。
import { useLocale } from '../../../../plugin-support.js';
import {
  ConversationQuestionFlow,
  useConversationCanAnswerToolCall,
  type ConversationToolCallProps,
  type UIPluginElementProps,
} from '../../../../public.js';
import { parseHumanQuestionRequest, parseHumanQuestionResult } from './contract.js';
import { HumanQuestionFlow } from './question-flow.js';

export interface AskUserQuestionProps extends ConversationToolCallProps, UIPluginElementProps {}

// 问答工具卡片总入口：校验问题参数，区分待作答表单与已提交回执（含文本题时用 HumanQuestionFlow，纯选择题用 ConversationQuestionFlow）。
export function CanonicalAskUserQuestion(props: AskUserQuestionProps) {
  const labels = useLocale('humanQuestion');
  const wrap = (content: import('react').ReactNode) => (
    <div
      className={props.className}
      style={props.style}
      id={props.id}
      role={props.role}
      aria-label={props['aria-label']}
      aria-describedby={props['aria-describedby']}
      onClick={props.onClick}
    >
      {content}
    </div>
  );
  const canAnswer = useConversationCanAnswerToolCall();
  const request = parseHumanQuestionRequest(props.args);
  if (request === undefined) {
    return wrap(<p>{labels.unavailable}</p>);
  }

  const result = parseHumanQuestionResult(props.result, request);
  if (props.result !== undefined && result === undefined) {
    return wrap(<p>{labels.unavailable}</p>);
  }

  const waiting =
    result === undefined &&
    props.status.type === 'requires-action' &&
    canAnswer &&
    typeof props.addResult === 'function';
  const onComplete = waiting ? (answers: Record<string, string[]>) => props.addResult!({ answers }) : undefined;
  return wrap(
    request.steps.some((step) => step.selectionMode === 'text') ? (
      <HumanQuestionFlow steps={request.steps} choice={result?.answers} labels={labels} onComplete={onComplete} />
    ) : (
      <ConversationQuestionFlow
        steps={request.steps.map((step) => ({ ...step, selectionMode: step.selectionMode as 'single' | 'multiple' }))}
        choice={result?.answers}
        onComplete={onComplete}
      />
    ),
  );
}
