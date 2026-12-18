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
  // 工具开始时参数可能还没到，参数收齐也不代表已经可以作答。
  if (props.status.type === 'running' && props.result === undefined) {
    return null;
  }

  const request = parseHumanQuestionRequest(props.args);
  if (request === undefined) {
    return wrap(<p>{labels.unavailable}</p>);
  }

  // 用户直接发送下一条消息时，assistant-ui 用这条取消回执结束未作答的工具调用。
  if (
    props.isError &&
    typeof props.result === 'object' &&
    props.result !== null &&
    'error' in props.result &&
    props.result.error === 'Tool call cancelled by user'
  ) {
    return wrap(
      <div data-agent-ui-owned='' className='flex min-w-0 flex-col gap-1' data-state='skipped'>
        {request.steps.map((step) => (
          <h4 data-agent-ui-owned='' className='text-sm font-medium break-words' key={step.id}>{step.question}</h4>
        ))}
        <span data-agent-ui-owned='' className='text-xs text-foreground/60'>{labels.skipped}</span>
      </div>,
    );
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
