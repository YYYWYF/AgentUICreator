// 通用工具卡片的组合入口：串起参数、执行状态、审批和结果展示。
'use client';

import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type FC,
  type NamedExoticComponent,
  type ReactNode,
} from 'react';
import type { UIPluginElementProps } from '../../../../public.js';
import {
  AlertCircleIcon,
  cn,
  useConversationCommandDecisionRecord,
  useLocale,
  type ToolCallMessagePartStatus,
} from '../../../../plugin-support.js';
import {
  ToolFallbackRoot,
  ToolFallbackTrigger,
  ToolFallbackContent,
} from './tool-card.js';
import {
  ToolFallbackArgs,
  ToolFallbackResult,
  ToolFallbackError,
  formatUnknownValue,
} from './tool-content.js';
import { ToolFallbackApproval, useToolApproval } from './approval/approval.js';
import {
  isSettled,
  offersInterruptAction,
  type ToolFallbackApprovalAppearance,
} from './approval/approval-model.js';
import {
  useToolResultPresentation,
  type ToolResultContentProps,
} from './result/result-content.js';
import type {
  ToolCallRenderContext,
  ToolCallComponentProps,
  ToolResultComponents,
  ToolCallInput,
  ToolCallData,
  ToolErrorRenderContext,
} from './render-types.js';
export type { ToolFallbackRootProps } from './tool-card.js';
export type {
  ToolApprovalClassNames,
  ToolApprovalStyles,
} from './approval/approval-model.js';

// 工具卡片展示配置：支持整卡替换（renderToolCall）、局部组件覆盖（components）及展开状态控制。
export interface ToolCardPresentationProps
  extends UIPluginElementProps,
    ToolFallbackApprovalAppearance {
  /** 完全自定义工具卡片布局；参数提供已拼好的 header 和 defaultView。 */
  renderToolCall?: ((view: ToolCallRenderContext) => ReactNode) | undefined;
  /** 按区块局部替换默认组件（如 Header、Args、Approval、Result、Error、ApprovalCard）。 */
  components?: ToolResultComponents | undefined;
  /** 受控展开状态；传入后由外部控制卡片展开或收起。 */
  expanded?: boolean;
  /** 非受控模式下的初始展开状态。 */
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  buttonProps?: Omit<
    ComponentProps<typeof ToolFallbackTrigger>,
    'toolName' | 'status' | 'responseDeliveryStatus' | 'children'
  >;
  contentProps?: Omit<ComponentProps<typeof ToolFallbackContent>, 'children'>;
  argsProps?: Omit<
    ComponentProps<typeof ToolFallbackArgs>,
    'argsText' | 'children'
  >;
  resultProps?: Omit<
    ComponentProps<typeof ToolFallbackResult>,
    'result' | 'children'
  >;
  errorProps?: Omit<
    ComponentProps<typeof ToolFallbackError>,
    'status' | 'children'
  >;
  approvalProps?: Omit<ComponentProps<'div'>, 'children'>;
}
export type ToolCallCardProps = ToolCallInput &
  ToolCardPresentationProps &
  Omit<ToolResultContentProps, 'result'>;
type FallbackProps = ToolCallCardProps & {
  status: ToolCallMessagePartStatus;
  commandRecord?: ReturnType<typeof useConversationCommandDecisionRecord>;
  structuredResults?: boolean;
  resultOnly?: boolean;
};

// 工具卡片主实现：串联折叠状态、审批交互、结果解析，并按配置交给默认或自定义渲染器。
const ToolFallbackImpl: FC<FallbackProps> = (props) => {
  const labels = useLocale('toolPresentation');
  const { status, args, toolName } = props;
  if (
    status.type === 'incomplete' && status.reason === 'tool-calls' &&
    status.error == null && !props.isError && props.result === undefined &&
    !props.approval && !props.interrupt && !props.decisionRequest
  ) {
    const expert = typeof args === 'object' && args !== null &&
      'subagent_type' in args && typeof args.subagent_type === 'string'
      ? args.subagent_type.trim() : undefined;
    return (
      <div data-agent-ui-owned='' data-slot='tool-missing-result'
        className={cn('text-muted-foreground flex items-start gap-2 py-1.5 text-sm', props.className)}
        style={props.style}>
        <AlertCircleIcon aria-hidden='true' className='mt-0.5 size-4 shrink-0' />
        <div className='min-w-0 wrap-anywhere'>
          <div className='font-medium'>{expert || toolName}</div>
          <div>{labels.missingResult}</div>
        </div>
      </div>
    );
  }
  return <InteractiveToolCard {...props} />;
};

const InteractiveToolCard: FC<FallbackProps> = ({
  messageId,
  partIndex,
  toolCallId,
  toolName,
  args,
  argsText,
  result,
  isPreliminary,
  isError,
  messages,
  status,
  responseDeliveryStatus,
  addResult,
  resume,
  resumeInterrupt,
  interrupt,
  approval,
  respondToApproval,
  decisionRequest,
  submitDecision,
  unstable_recordInteraction,
  artifact,
  timing,
  mcp,
  providerMetadata,
  modelContent,
  parentId,
  unstable_interactions,
  expanded,
  defaultExpanded,
  onExpandedChange,
  className,
  style,
  id,
  role,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescription,
  onClick,
  buttonProps,
  contentProps,
  argsProps,
  resultProps,
  errorProps,
  approvalProps,
  approvalClassNames,
  approvalStyles,
  renderToolCall,
  components,
  resolveFile,
  commandRecord,
  structuredResults,
  resultOnly,
}) => {
  const isCancelled =
    status.type === 'incomplete' && status.reason === 'cancelled';
  const isRequiresAction = status.type === 'requires-action';
  const shouldRenderApproval =
    approval != null ||
    decisionRequest != null ||
    (isRequiresAction &&
      offersInterruptAction(status, approval, interrupt, decisionRequest));
  const tool: ToolCallData = {
    ...(messageId === undefined ? {} : { messageId }),
    ...(partIndex === undefined ? {} : { partIndex }),
    toolCallId,
    toolName,
    args,
    result,
    status,
    ...(artifact === undefined ? {} : { artifact }),
    ...(timing === undefined ? {} : { timing }),
    ...(mcp === undefined ? {} : { mcp }),
    ...(providerMetadata === undefined ? {} : { providerMetadata }),
    ...(modelContent === undefined ? {} : { modelContent }),
    ...(parentId === undefined ? {} : { parentId }),
    ...(unstable_interactions === undefined ? {} : { unstable_interactions }),
    ...(argsText === undefined ? {} : { argsText }),
    ...(isPreliminary === undefined ? {} : { isPreliminary }),
    ...(isError === undefined ? {} : { isError }),
    ...(messages === undefined ? {} : { messages }),
    ...(approval === undefined ? {} : { approval }),
    ...(interrupt === undefined ? {} : { interrupt }),
    ...(responseDeliveryStatus === undefined ? {} : { responseDeliveryStatus }),
    ...((decisionRequest ?? commandRecord?.request) === undefined
      ? {}
      : { decisionRequest: decisionRequest ?? commandRecord?.request }),
  };
  // 自动展开/收起规则：需要用户操作/审批时自动展开；执行完成且无需审批时自动收起。
  const [open, setOpen] = useState(defaultExpanded ?? isRequiresAction);
  const isComplete = status.type === 'complete' && !isPreliminary;
  const [prevComplete, setPrevComplete] = useState(isComplete);
  if (isComplete !== prevComplete) {
    setPrevComplete(isComplete);
    if (isComplete && !shouldRenderApproval) setOpen(false);
  }
  const [prevRequiresAction, setPrevRequiresAction] =
    useState(isRequiresAction);
  if (isRequiresAction !== prevRequiresAction) {
    setPrevRequiresAction(isRequiresAction);
    if (isRequiresAction) setOpen(true);
  }
  const approvalHadFocusRef = useRef(false);
  const approvalElementRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const carryFocusRef = useRef(false);
  useLayoutEffect(() => {
    const element = approvalElementRef.current;
    if (
      !element ||
      element.isConnected ||
      isRequiresAction ||
      !approvalHadFocusRef.current
    )
      return;
    const shouldFocus = approval == null || !isSettled(approval);
    approvalHadFocusRef.current = false;
    const { activeElement, body } = element.ownerDocument;
    if (shouldFocus && (activeElement == null || activeElement === body))
      triggerRef.current?.focus({ preventScroll: true });
  }, [approval, isRequiresAction, status.type]);

  // 审批状态与操作逻辑：即使外部完全自定义了审批 UI，这里的逻辑也会继续生效。
  const approvalPresentation = useToolApproval({
    tool,
    addResult,
    resume,
    resumeInterrupt,
    interrupt,
    approval,
    respondToApproval,
    decisionRequest,
    submitDecision,
    status,
    commandRecord,
    forwardedRef: null,
    carryFocusRef,
    ...approvalProps,
    approvalClassNames,
    approvalStyles,
    onFocusCapture: (event) => {
      approvalProps?.onFocusCapture?.(event);
      const root =
        event.currentTarget.closest('[data-slot="tool-fallback-root"]') ??
        event.currentTarget.closest('[data-slot="tool-result"]');
      triggerRef.current =
        root?.querySelector<HTMLButtonElement>(
          '[data-slot="tool-fallback-trigger"]',
        ) ?? null;
      approvalElementRef.current = event.currentTarget;
      approvalHadFocusRef.current = true;
    },
    onBlurCapture: (event) => {
      approvalProps?.onBlurCapture?.(event);
      const target = event.relatedTarget;
      if (
        !(target
          ? event.currentTarget.contains(target as Node)
          : event.currentTarget.contains(
              event.currentTarget.ownerDocument.activeElement,
            ))
      )
        approvalHadFocusRef.current = false;
    },
  });
  const output = useToolResultPresentation(
    { result, components, ...(resolveFile ? { resolveFile } : {}) },
    structuredResults ?? false,
    <ToolFallbackResult result={result} {...resultProps} />,
  );
  const structured = output.context.kind === 'parts';
  const onOpenChange = (value: boolean) => {
    setOpen(value);
    onExpandedChange?.(value);
  };
  const errorText =
    status.type === 'incomplete' && status.error != null
      ? formatUnknownValue(status.error)
      : '';
  const error: ToolErrorRenderContext | undefined =
    status.type === 'incomplete' && errorText
      ? { status, error: status.error, errorText, cancelled: isCancelled }
      : undefined;
  const methods = {
    ...approvalPresentation.methods,
    ...(unstable_recordInteraction ? { unstable_recordInteraction } : {}),
  };
  const owner: ToolCallComponentProps = {
    tool,
    methods,
    approval: approvalPresentation.context,
    result: output.context,
    error,
  };
  // 局部模块替换：若外部通过 components 传入了自定义子组件，则优先渲染自定义组件。
  const Header = components?.Header;
  const Args = components?.Args;
  const Approval = components?.Approval;
  const Result = components?.Result;
  const Error = components?.Error;
  const trigger = (
    <ToolFallbackTrigger
      toolName={toolName}
      status={status}
      responseDeliveryStatus={responseDeliveryStatus}
      {...buttonProps}
    />
  );
  const defaultArgs = argsText ? (
    <ToolFallbackArgs
      argsText={argsText}
      className={cn(isCancelled && 'opacity-60')}
      {...argsProps}
    />
  ) : null;
  const title = Header ? (
    <Header
      {...owner}
      expanded={expanded ?? open}
      onExpandedChange={onOpenChange}
      defaultView={trigger}
    />
  ) : (
    trigger
  );
  const argumentsView = Args ? (
    <Args
      {...owner}
      args={args}
      argsText={argsText}
      defaultView={defaultArgs}
    />
  ) : (
    defaultArgs
  );
  const approvalView =
    Approval && owner.approval ? (
      <Approval
        {...owner}
        approval={owner.approval}
        defaultView={approvalPresentation.view}
      />
    ) : (
      approvalPresentation.view
    );
  const resultView =
    result === undefined ? null : Result ? (
      <Result {...owner} defaultView={output.view} />
    ) : (
      output.view
    );
  const defaultError = error ? (
    <ToolFallbackError status={status} {...errorProps} />
  ) : null;
  const errorView =
    Error && error ? (
      <Error {...owner} error={error} defaultView={defaultError} />
    ) : (
      defaultError
    );
  // 独立可用的卡片头部摘要（包含标题栏与可折叠的参数区），可供自定义渲染器单独摆放。
  const header = (
    <ToolFallbackRoot open={expanded ?? open} onOpenChange={onOpenChange}>
      {title}
      <ToolFallbackContent {...contentProps}>
        {argumentsView}
      </ToolFallbackContent>
    </ToolFallbackRoot>
  );
  const views = {
    header,
    args: argumentsView,
    approval: approvalView,
    result: resultView,
    error: errorView,
  };
  const body = (
    <>
      {views.error}
      {views.approval}
      {views.result}
    </>
  );
  const appearance = {
    className,
    style,
    id,
    role,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescription,
    onClick,
  };
  // 默认折叠卡片：普通结果放在折叠内容内；结构化结果（图片/文件/文本块）直接展示在卡片下方。
  const card = (
    <ToolFallbackRoot
      {...(!structured ? appearance : {})}
      open={expanded ?? open}
      onOpenChange={onOpenChange}
    >
      {title}
      <ToolFallbackContent {...contentProps}>
        {views.error}
        {views.args}
        {views.approval}
        {!structured && views.result}
      </ToolFallbackContent>
    </ToolFallbackRoot>
  );
  const wrap = (children: ReactNode) => (
    <div
      {...appearance}
      data-agent-ui-owned=""
      data-slot="tool-result"
      className={cn('flex min-w-0 max-w-full flex-col gap-3', className)}
    >
      {children}
    </div>
  );
  // 最终渲染分流：仅结果模式 → 自定义审批卡片 → 自定义整卡渲染 → 默认工具卡片。
  if (resultOnly) return <div {...appearance}>{views.result}</div>;
  const ApprovalCard = components?.ApprovalCard;
  if (ApprovalCard && owner.approval) {
    return wrap(
      <ApprovalCard
        {...owner}
        approval={owner.approval}
        header={header}
        defaultView={body}
        views={views}
        expanded={expanded ?? open}
        onExpandedChange={onOpenChange}
      />,
    );
  }
  if (renderToolCall) {
    const rendered = renderToolCall({ header, defaultView: body });
    return rendered == null ? null : wrap(rendered);
  }
  return structured
    ? wrap(
        <>
          {card}
          {views.result}
        </>,
      )
    : card;
};

type ToolCardComponents = {
  Root: typeof ToolFallbackRoot;
  Trigger: typeof ToolFallbackTrigger;
  Content: typeof ToolFallbackContent;
  Args: typeof ToolFallbackArgs;
  Result: typeof ToolFallbackResult;
  Error: typeof ToolFallbackError;
  Approval: typeof ToolFallbackApproval;
};
const ToolFallback: NamedExoticComponent<FallbackProps> & ToolCardComponents =
  Object.assign(memo(ToolFallbackImpl), {
    Root: ToolFallbackRoot,
    Trigger: ToolFallbackTrigger,
    Content: ToolFallbackContent,
    Args: ToolFallbackArgs,
    Result: ToolFallbackResult,
    Error: ToolFallbackError,
    Approval: ToolFallbackApproval,
  });
ToolFallback.displayName = 'ToolFallback';
export {
  formatUnknownValue,
  offersInterruptAction,
  ToolFallback,
  ToolFallbackApproval,
  ToolFallbackArgs,
  ToolFallbackContent,
  ToolFallbackError,
  ToolFallbackResult,
  ToolFallbackRoot,
  ToolFallbackTrigger,
};
// 工具卡片对外入口：挂载命令审批记录并附带子组件（ToolCallCard.Root / Trigger / Content / Args / Result / Error / Approval）。
export const ToolCallCard: FC<
  ToolCallCardProps & { structuredResults?: boolean; resultOnly?: boolean }
> &
  ToolCardComponents = Object.assign(
  function ToolCallCard(
    props: ToolCallCardProps & {
      structuredResults?: boolean;
      resultOnly?: boolean;
    },
  ) {
    const supplied =
      props.status.type === 'requires-action' &&
      props.decisionRequest &&
      props.submitDecision
        ? { request: props.decisionRequest, submit: props.submitDecision }
        : undefined;
    const record = useConversationCommandDecisionRecord(
      props.toolCallId,
      supplied,
    );
    const resolved = record?.pending
      ? {
          ...props,
          addResult: undefined,
          decisionRequest: record.request,
          submitDecision: record.submit,
          status: { type: 'requires-action' as const, reason: 'interrupt' },
        }
      : props;
    return (
      <ToolFallback
        {...(resolved as unknown as FallbackProps)}
        commandRecord={record}
      />
    );
  },
  {
    Root: ToolFallbackRoot,
    Trigger: ToolFallbackTrigger,
    Content: ToolFallbackContent,
    Args: ToolFallbackArgs,
    Result: ToolFallbackResult,
    Error: ToolFallbackError,
    Approval: ToolFallbackApproval,
  },
);
