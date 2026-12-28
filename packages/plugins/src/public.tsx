import { useSuggestionRequest } from './internal/adapters-generated/assistant-ui/suggestion-request.js';
import { parseMessageSpeaker, type MessageSpeaker } from './plugins/conversation-surface/adapters/presentation/message-speaker.js';
import {
  type ConversationMessage,
  type ConversationThreadComponents,
  type ConversationMessagePartGroup,
  type ConversationReasoningGroupRenderScope,
  type ConversationToolGroupRenderScope,
  type ConversationToolFallbackRenderScope,
  type ConversationTaskGroupRenderScope,
  type ConversationUserEditComposerRenderScope,
  type ConversationAssistantResponseFooterRenderScope,
  toConversationMessagePartGroup,
  type ConversationToolCallStatus,
  type ConversationCommandDecisionRequest,
  type ConversationCommandDecisionBinding,
  type ConversationToolCallProps,
  type ConversationToolCallComponent,
  type ConversationToolkitEntry,
  type ConversationToolkit,
  createConversationToolkit,
  type ConversationToolTimelineRenderScope,
  type ConversationThinkingIndicatorRenderScope,
} from "@za38.03/agent-ui-runtime/plugin-api";
export {
  type ConversationMessage,
  type ConversationThreadComponents,
  type ConversationMessagePartGroup,
  type ConversationReasoningGroupRenderScope,
  type ConversationToolGroupRenderScope,
  type ConversationToolFallbackRenderScope,
  type ConversationTaskGroupRenderScope,
  type ConversationUserEditComposerRenderScope,
  type ConversationAssistantResponseFooterRenderScope,
  toConversationMessagePartGroup,
  type ConversationToolCallStatus,
  type ConversationCommandDecisionRequest,
  type ConversationCommandDecisionBinding,
  type ConversationToolCallProps,
  type ConversationToolCallComponent,
  type ConversationToolkitEntry,
  type ConversationToolkit,
  createConversationToolkit,
  type ConversationToolTimelineRenderScope,
  type ConversationThinkingIndicatorRenderScope,
} from "@za38.03/agent-ui-runtime/plugin-api";import type { ConversationComposerInputProps, ConversationComposerRootProps, ConversationComposerDropzoneProps } from "./composer-support.js";
export type { ConversationComposerInputProps, ConversationComposerRootProps, ConversationComposerDropzoneProps } from "./composer-support.js";
import { useLocale, DEFAULT_AGENT_UI_MESSAGES } from "./locale.js";
import { createConversationTransientMessageService as createInternalTransientMessageService } from "./conversation-transient-message-service.js";
import { ConversationTransientMessageProvider as InternalTransientMessageProvider, ConversationTransientMessages as InternalTransientMessages, useTransientMessages as useInternalTransientMessages } from "./internal/conversation-transient-messages.js";
export interface TransientMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly role: "user" | "assistant" | "system";
  readonly type: "normal" | "error";
  readonly text: string;
  readonly afterMessageId: string | null;
  readonly afterMessageIndex: number;
}
export interface ConversationTransientMessageService {
  addMessage(input: { role: "user" | "assistant" | "system"; type?: "normal" | "error"; text: string }): string;
  getSnapshot(conversationId: string): readonly TransientMessage[];
  subscribe(listener: () => void): () => void;
  /** Runtime composition seam. Application code normally uses addMessage. */
  bindTarget(getTarget: () => { conversationId: string; messageIds: readonly string[] }): () => void;
}
export function createConversationTransientMessageService(): ConversationTransientMessageService {
  return createInternalTransientMessageService();
}
export interface ConversationTransientMessagesRenderScope { afterMessageId: string | null; }
export type { ConversationTransientMessagesProps } from "./plugins/transient-assistant-messages/adapters/presentation/transient-assistant-messages.js";
export function ConversationTransientMessages(props: import("./plugins/transient-assistant-messages/adapters/presentation/transient-assistant-messages.js").ConversationTransientMessagesProps): ReactElement {
  return <InternalTransientMessages {...props} />;
}
export interface ConversationTransientMessagesController {
  getSnapshot(): readonly TransientMessage[];
  subscribe(listener: () => void): () => void;
  addMessage: ConversationTransientMessageService['addMessage'];
}
export function useTransientMessages(): ConversationTransientMessagesController;
export function useTransientMessages<T>(selector: (messages: readonly TransientMessage[]) => T): T;
export function useTransientMessages<T>(selector?: (messages: readonly TransientMessage[]) => T): ConversationTransientMessagesController | T {
  return useInternalTransientMessages(selector);
}
export function ConversationTransientMessageProvider(props: { service: ConversationTransientMessageService; conversationId: string; children: ReactNode }): ReactElement {
  return <InternalTransientMessageProvider {...props} />;
}
import { ConversationComposerGuardProvider as InternalComposerGuardProvider } from "./internal/conversation-composer-guard.js";
import { ConversationCommandDecisionProvider as InternalCommandDecisionProvider } from "./internal/conversation-command-decisions.js";
export function ConversationComposerGuardProvider(props: { awaitingReply: boolean; interruptKey?: string | undefined; children: ReactNode }): ReactElement {
  return <InternalComposerGuardProvider {...props} />;
}
import { ConversationActionMoreMenu as InternalConversationActionMoreMenu, ConversationActionMoreMenuItem as InternalConversationActionMoreMenuItem } from "./internal/style-boundary/ConversationActionMoreMenu.js";
import { ComposerTextareaInput as InternalComposerTextareaInput } from "./internal/composer-input-host-context.js";
import type { AgentUITheme } from "./theme/theme-contract.js";
export { AGENT_UI_THEME_PRESETS, AGENT_UI_DEFAULT_THEME, getAgentUIThemeColorScheme, isAgentUITheme } from "./theme/theme-contract.js";
export type { AgentUITheme, AgentUIColorScheme } from "./theme/theme-contract.js";
import { InternalConversationToolkitProvider, withConversationToolContext } from "./internal/conversation-toolkit-provider.js";
import {
  ConversationOptionList as InternalConversationOptionList,
  ConversationQuestionFlow as InternalConversationQuestionFlow,
  useConversationCanAnswerToolCall as useInternalConversationCanAnswerToolCall,
} from "./internal/conversation-question-flow.js";
export interface ConversationOption {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
}
export interface ConversationOptionListProps {
  options: readonly ConversationOption[];
  selectionMode?: "single" | "multiple";
  defaultValue?: readonly string[];
  minSelections?: number;
  maxSelections?: number;
  onConfirm?: (ids: string[]) => void | Promise<void>;
}
export interface ConversationQuestionStep {
  id: string;
  question: string;
  description?: string;
  options: readonly ConversationOption[];
  selectionMode: "single" | "multiple";
  minSelections: number;
  maxSelections: number;
}
export interface ConversationQuestionFlowLabels {
  back: string;
  next: string;
  submit: string;
  submitting: string;
  answered: string;
  noneSelected: string;
}
export interface ConversationQuestionFlowProps {
  steps: readonly ConversationQuestionStep[];
  choice?: Readonly<Record<string, readonly string[]>> | undefined;
  onComplete?: ((answers: Record<string, string[]>) => void | Promise<void>) | undefined;
}
export function ConversationOptionList(props: ConversationOptionListProps): ReactElement {
  const messages = useLocale("humanQuestion");
  return <InternalConversationOptionList {...props} confirmLabel={messages.submit} />;
}
export function ConversationQuestionFlow(props: ConversationQuestionFlowProps): ReactElement | null {
  const messages = useLocale("humanQuestion");
  return <InternalConversationQuestionFlow {...props} labels={messages} />;
}
export function useConversationCanAnswerToolCall(): boolean {
  return useInternalConversationCanAnswerToolCall();
}
import { AgentUIRoot as InternalAgentUIRoot, usePortalContainer as useInternalAgentUIPortalContainer } from "./internal/style-boundary/AgentUIRoot.js";
import { AgentUIDialog as InternalAgentUIDialog } from "./internal/style-boundary/AgentUIDialog.js";
import { DialogContent as InternalAgentUIDialogContent } from "./internal/adapters-generated/assistant-ui/components/ui/dialog.js";
import { Tooltip as InternalAgentUITooltip, TooltipTrigger as InternalAgentUITooltipTrigger, TooltipContent as InternalAgentUITooltipContent, TooltipProvider as InternalAgentUITooltipProvider } from "./internal/adapters-generated/assistant-ui/components/ui/tooltip.js";
import { Popover as InternalAgentUIPopover, PopoverTrigger as InternalAgentUIPopoverTrigger, PopoverContent as InternalAgentUIPopoverContent } from "./internal/adapters-generated/assistant-ui/components/ui/popover.js";
import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import type { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import {
  ConversationThreadListItemComposition,
  type ConversationThreadListItemProps,
  type ConversationThreadListItemOptions,
  type ConversationThreadListArchiveOption,
  type ConversationThreadListArchiveOptionConfig,
  type ConversationThreadListRenameOption,
  type ConversationThreadListRenameOptionConfig,
} from "./internal/conversation-thread-list-item.js";
export type {
  ConversationThreadListItemProps,
  ConversationThreadListItemOptions,
  ConversationThreadListArchiveOption,
  ConversationThreadListArchiveOptionConfig,
  ConversationThreadListRenameOption,
  ConversationThreadListRenameOptionConfig,
};
import {
  CanonicalUserEditComposer as InternalCanonicalUserEditComposer,
  CanonicalComposer as InternalConversationCanonicalComposer,
  ComposableThread as InternalConversationThread,
  type ThreadComponents as InternalThreadComponents,
} from "./internal/composable-thread.js";
import { Sources as InternalSources } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/sources.aui.js";
import { File as InternalFile } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/file.js";
import { Image as InternalImage } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/image.js";
import { ToolCall as InternalToolCall } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/tool-call.js";

import { MarkdownText as InternalMarkdownText } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/markdown-text.js";
import { Reasoning as InternalReasoning } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/reasoning.aui.js";
import {
  ReasoningRoot as InternalReasoningRoot,
  ReasoningTrigger as InternalReasoningTrigger,
  ReasoningContent as InternalReasoningContent,
  ReasoningText as InternalReasoningText,
} from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/reasoning.aui.js";
import {
  ToolGroupRoot as InternalToolGroupRoot,
  ToolGroupTrigger as InternalToolGroupTrigger,
  ToolGroupContent as InternalToolGroupContent,
} from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/tool-group.aui.js";
import {
  Collapsible as InternalCollapsible,
  CollapsibleContent as InternalCollapsibleContent,
  CollapsibleTrigger as InternalCollapsibleTrigger,
} from "./internal/adapters-generated/assistant-ui/components/ui/collapsible.js";
import { Button as InternalButton } from "./internal/adapters-generated/assistant-ui/components/ui/button.js";
import {
  TooltipIconButton as InternalTooltipIconButton,
} from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/tooltip-icon-button.js";
import { TooltipProvider as InternalTooltipProvider } from "./internal/adapters-generated/assistant-ui/components/ui/tooltip.js";
import {
  ActionBarPrimitive,
  BranchPickerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  SuggestionPrimitive,
  ThreadListPrimitive as InternalConversationThreadListPrimitive,
  ThreadPrimitive,
  defineToolkit,
  useAuiState as useInternalConversationState,
  useAuiEvent as useInternalConversationEvent,
  useAui,
  type ThreadMessage,
} from "@assistant-ui/react";
import {
  ThreadListNew as InternalConversationThreadListNew,
  ThreadListRoot as InternalConversationThreadListRoot,
  ThreadListSearch as InternalConversationThreadListSearch,
  useThreadListGroups as useInternalConversationThreadListGroups,
} from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/thread-list.aui.js";
import { AgentPlan as InternalAgentPlan } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/agent-plan.js";
import { AgentStatus as InternalAgentStatus } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/agent-status.js";
import {
  AgentStatus as InternalTaskAgentStatus,
  TaskTray as InternalTaskTray,
} from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/agent-status.aui.js";
import { SubagentList as InternalSubagentList } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/subagent-list.js";
import { JobProgress as InternalJobProgress } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/job-progress.js";
import { ConversationTaskGroupComposition as InternalTaskGroup } from "./internal/conversation-task-group.js";
import { Badge as InternalBadge } from "./internal/adapters-generated/assistant-ui/components/ui/badge.js";
import { Input as InternalInput } from "./internal/adapters-generated/assistant-ui/components/ui/input.js";
import { Skeleton as InternalSkeleton } from "./internal/adapters-generated/assistant-ui/components/ui/skeleton.js";
import type {
  ComponentProps,
  ComponentType,
  ReactElement,
  ReactNode,
} from "react";
export function AgentUIRoot({ theme, children }: { theme: AgentUITheme; children: ReactNode }): ReactElement {
  return <InternalAgentUIRoot theme={theme}>{children}</InternalAgentUIRoot>;
}
export function usePortalContainer(): HTMLElement | null {
  return useInternalAgentUIPortalContainer() ?? null;
}
export const AgentUITooltip: ComponentType<TooltipPrimitive.Root.Props> = InternalAgentUITooltip;
export const AgentUITooltipTrigger: ComponentType<TooltipPrimitive.Trigger.Props> = InternalAgentUITooltipTrigger;
export const AgentUITooltipContent: ComponentType<TooltipPrimitive.Popup.Props & Pick<TooltipPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">> = InternalAgentUITooltipContent;
export const AgentUITooltipProvider: ComponentType<TooltipPrimitive.Provider.Props> = InternalAgentUITooltipProvider;
export const AgentUIPopover: ComponentType<PopoverPrimitive.Root.Props> = InternalAgentUIPopover;
export const AgentUIPopoverTrigger: ComponentType<PopoverPrimitive.Trigger.Props> = InternalAgentUIPopoverTrigger;
export const AgentUIPopoverContent: ComponentType<PopoverPrimitive.Popup.Props & Pick<PopoverPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">> = InternalAgentUIPopoverContent;
/** Unstyled Dialog primitives. Portal preserves AgentUIRoot theme but supplies no positioning.
 * Use styled AgentUIDialogContent directly inside Root, or style Popup/Backdrop explicitly. */
export const AgentUIDialog: Readonly<{
  Root: ComponentType<DialogPrimitive.Root.Props>;
  Trigger: ComponentType<DialogPrimitive.Trigger.Props>;
  Portal: ComponentType<Omit<DialogPrimitive.Portal.Props, "container">>;
  Backdrop: ComponentType<DialogPrimitive.Backdrop.Props>;
  Popup: ComponentType<DialogPrimitive.Popup.Props>;
  Title: ComponentType<DialogPrimitive.Title.Props>;
  Description: ComponentType<DialogPrimitive.Description.Props>;
  Close: ComponentType<DialogPrimitive.Close.Props>;
}> = InternalAgentUIDialog;
/** Styled centered Popup with its own themed Portal and Backdrop; requires package styles.css.
 * Render directly inside AgentUIDialog.Root, without an additional Portal. */
export const AgentUIDialogContent: ComponentType<DialogPrimitive.Popup.Props & { showCloseButton?: boolean }> = InternalAgentUIDialogContent;
import { forwardRef, useContext, useMemo, useSyncExternalStore } from "react";
import { ConversationMessageMetadataContext, ConversationToolOutputContext, type ConversationMessageMetadataTarget } from '@za38.03/agent-ui-runtime/plugin-api';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  RefreshCwIcon,
  PlusIcon,
} from "lucide-react";
import { cn } from "./internal/vendor-generated/assistant-ui/lib/utils.js";
import {
  DataMessageUIRegistration as InternalDataMessageUIRegistration,
  defineDataMessageUI as internalDefineDataMessageUI,
} from "./internal/data-message-ui.js";
export interface DataMessageUIRenderProps<TData = unknown> {
  data: TData;
}
export interface DataMessageUIDefinition<TData = unknown> {
  name: string;
  render: ComponentType<DataMessageUIRenderProps<TData>>;
}
export const defineDataMessageUI: <TData>(definition: DataMessageUIDefinition<TData>) => DataMessageUIDefinition<never> = internalDefineDataMessageUI;
export const DataMessageUIRegistration: ComponentType<{ definition: DataMessageUIDefinition<never> }> = InternalDataMessageUIRegistration;

export interface ConversationState {
  readonly thread: ConversationThreadSnapshot;
  readonly message: ConversationMessageState;
  readonly part: ConversationPartState;
  readonly threads: ConversationThreadListState;
  readonly threadListItem: ConversationThreadListItemState;
  readonly optional: ConversationOptionalState;
}

/** Missing rendering scopes return undefined; errors from an available scope still propagate. */
export interface ConversationOptionalState {
  readonly thread: ConversationThreadSnapshot | undefined;
  readonly message: ConversationMessageState | undefined;
  readonly part: ConversationPartState | undefined;
  readonly threads: ConversationThreadListState | undefined;
  readonly threadListItem: ConversationThreadListItemState | undefined;
}

export interface ConversationThreadListItemState extends Readonly<Record<string, unknown>> {
  readonly id: string;
  readonly remoteId: string | undefined;
  readonly externalId: string | undefined;
  readonly title?: string | undefined;
  readonly lastMessageAt?: Date | undefined;
  readonly status?: 'new' | 'regular' | 'archived' | 'deleted';
  readonly isRunning?: boolean;
  readonly custom?: Record<string, unknown> | undefined;
}

export interface ConversationThreadListState {
  readonly mainThreadId: string;
  readonly newThreadId: string | null;
  readonly isLoading: boolean;
  readonly isLoadingMore: boolean;
  readonly hasMore: boolean;
  readonly canUnarchive: boolean;
  readonly loadError: unknown;
  readonly switchError: { readonly threadId: string; readonly error: unknown } | undefined;
  readonly threadIds: readonly string[];
  readonly archivedThreadIds: readonly string[];
  readonly threadItems: readonly ConversationThreadListItemState[];
}

export function ConversationIf({
  condition,
  children,
}: Readonly<{
  condition: (state: ConversationState) => boolean;
  children?: ReactNode;
}>) {
  return useConversation(condition) ? <>{children}</> : null;
}

export function ConversationCanonicalUserEditComposer({ input }: Readonly<{ input?: ReactNode }> = {}) {
  return <InternalCanonicalUserEditComposer input={input} />;
}

export interface ConversationThreadProps {
  components?: ConversationThreadComponents | undefined;
  autoFocus?: boolean | undefined;
  composer?: ReactNode | null | undefined;
}

/** General facade with the built-in response footer retained for compatibility. */
export function ConversationThread(props: Readonly<ConversationThreadProps>) {
  return <ConversationThreadBase {...props} components={{
    ...props.components,
    AssistantResponseFooter: props.components?.AssistantResponseFooter ?? CanonicalAssistantResponseFooter,
  }} />;
}

/** Slot-composed projects provide their footer explicitly, without default actions. */
export function ConversationThreadBase({
  components,
  autoFocus,
  composer,
}: Readonly<ConversationThreadProps>) {
  const ToolFallback = components?.ToolFallback;
  const resolvedFallback = useMemo(() => ToolFallback ? withConversationToolContext(ToolFallback) : undefined, [ToolFallback]);
  return (
    <InternalConversationThread
      {...(components === undefined
        ? {}
        : { components: { ...components, ToolFallback: resolvedFallback } as unknown as InternalThreadComponents })}
      {...(autoFocus === undefined ? {} : { autoFocus })}
      composer={composer}
    />
  );
}

export { ConversationCanonicalComposer, type ConversationCanonicalComposerProps } from "./plugins/composer/adapters/presentation/composer.js";

/** Canonical textarea fallback for optional Composer input Slots. */
export function ConversationComposerTextareaInput(props: ConversationComposerInputProps = {}) {
  return <InternalComposerTextareaInput {...props} />;
}

export { ConversationComposerAddAttachment, type ConversationComposerAddAttachmentProps } from "./plugins/add-attachment-action/adapters/presentation/add-attachment-action.js";
export { ConversationComposerDictate, ConversationComposerStopDictation, type ConversationComposerDictateProps, type ConversationComposerStopDictationProps } from "./plugins/dictation-action/adapters/presentation/dictation-action.js";
export { ConversationComposerSend, ConversationComposerCancel, type ConversationComposerSendProps, type ConversationComposerCancelProps } from "./plugins/submit-action/adapters/presentation/submit-action.js";

export interface ConversationSuggestionRequestItem {
  prompt: string;
  title?: string | undefined;
  label?: string | undefined;
  data?: import('./composer-support.js').ComposerData | undefined;
}

export interface ConversationSuggestionProps
  extends Omit<ComponentProps<"button">, "children"> {
  /** A prompt for a genuinely hard-coded suggestion. Runtime suggestions use
   * ConversationSuggestionTrigger instead. */
  prompt: string;
  send?: boolean | undefined;
  clearComposer?: boolean | undefined;
  requestItem?: ConversationSuggestionRequestItem | undefined;
  children?: ReactNode;
}

export interface ConversationSuggestionsProps {
  children: () => ReactNode;
}

/**
 * Renders the current assistant-ui runtime suggestion scope through the
 * stable Agent UI facade.
 */
export function ConversationSuggestions({
  children,
}: Readonly<ConversationSuggestionsProps>) {
  return (
    <ThreadPrimitive.Suggestions>
      {() => children()}
    </ThreadPrimitive.Suggestions>
  );
}

export type ConversationSuggestionTriggerProps = ComponentProps<"button"> & {
  asChild?: boolean | undefined;
  render?: ReactElement | undefined;
  send?: boolean | undefined;
  clearComposer?: boolean | undefined;
};

export function ConversationSuggestionTrigger(
  props: Readonly<ConversationSuggestionTriggerProps>,
) {
  const { onClick, ...nativeProps } = props;
  const suggestion = useInternalConversationState(state => state.suggestion);
  const item = { prompt: suggestion.prompt, title: suggestion.title, label: suggestion.label };
  const request = useSuggestionRequest(item, props.send ?? false, props.clearComposer, onClick);
  const messages = useLocale('starterSuggestions');
  return <><SuggestionPrimitive.Trigger {...nativeProps} onClick={request.onClick} />
    {request.failed && <span role='alert'>{messages.requestFailed}</span>}</>;
}

export type ConversationSuggestionTitleProps = ComponentProps<"span"> & {
  asChild?: boolean;
  render?: ReactElement | undefined;
};

export function ConversationSuggestionTitle(
  props: Readonly<ConversationSuggestionTitleProps>,
) {
  return <SuggestionPrimitive.Title {...props} />;
}

export type ConversationSuggestionDescriptionProps = ConversationSuggestionTitleProps;

export function ConversationSuggestionDescription(
  props: Readonly<ConversationSuggestionDescriptionProps>,
) {
  return <SuggestionPrimitive.Description {...props} />;
}

export function ConversationSuggestion({
  prompt,
  send,
  children,
  requestItem,
  clearComposer,
  onClick,
  ...props
}: Readonly<ConversationSuggestionProps>) {
  const request = useSuggestionRequest(requestItem ?? { prompt }, send ?? false, clearComposer, onClick);
  const messages = useLocale('starterSuggestions');
  return (<>
    <ThreadPrimitive.Suggestion
      prompt={prompt}
      {...(send === undefined ? {} : { send })}
      {...(clearComposer === undefined ? {} : { clearComposer })}
      {...props}
      onClick={request.onClick}
    >
      {children}
    </ThreadPrimitive.Suggestion>
    {request.failed && <span role='alert'>{messages.requestFailed}</span>}
  </>);
}

export function ConversationCommandDecisionProvider(props: {
  decisions: ReadonlyMap<string, ConversationCommandDecisionBinding>;
  children: ReactNode;
}): ReactElement {
  return <InternalCommandDecisionProvider {...props} />;
}

export interface ConversationToolkitProviderProps {
  toolkit: ConversationToolkit;
  children: ReactNode;
}

/** Extend the current Conversation Runtime with render-only toolkit entries. */
export function ConversationToolkitProvider({ toolkit, children }: ConversationToolkitProviderProps) {
  return <InternalConversationToolkitProvider toolkit={toolkit}>{children}</InternalConversationToolkitProvider>;
}

export function ConversationToolCall(
  props: Readonly<{
    label: string;
    activeLabel: string;
    query: string;
    request: string;
    result: string;
    running: boolean;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    className?: string | undefined;
  }>,
) {
  return <InternalToolCall {...(props as ComponentProps<typeof InternalToolCall>)} />;
}


/** Product source presentation contract; not an AG-UI wire event. */
export type ConversationSourcePart =
  | { sourceType: "url"; id: string; url: string; title?: string }
  | { sourceType: "document"; id: string; title: string; mediaType: string; filename?: string };

/** Delegate source presentation to the official assistant-ui Sources element. */
export function ConversationSource(props: Readonly<ConversationSourcePart>) {
  return <InternalSources type="source" status={{ type: "complete" }} {...props} />;
}

export type { UIPluginElementProps } from "./contracts.js";

export interface ConversationFileProps {
  filename?: string;
  data: string;
  mimeType: string;
  sourceType?: "url" | "id";
}

/** Official File presentation and download behavior behind the public facade. */
export function ConversationFile(props: Readonly<ConversationFileProps>) {
  const messages = useLocale("files");
  // Compose public upstream parts for URL file cards. Media and encoded payloads
  // retain the upstream high-level presentation and its parsing/size behavior.
  if ((props.sourceType === "url" || /^(https?:\/\/|blob:)/i.test(props.data)) && !/^(audio|video)\//i.test(props.mimeType) && !/^data:/i.test(props.data)) {
    const filename = props.filename || messages.unnamed;
    return <InternalFile.Root>
      <InternalFile.Icon mimeType={props.mimeType} />
      <div data-agent-ui-owned="" className="flex min-w-0 flex-1 flex-col gap-0.5"><InternalFile.Name>{filename}</InternalFile.Name></div>
      <InternalFile.Download data={props.data} mimeType={props.mimeType}
        {...(props.filename === undefined ? {} : { filename: props.filename })}
        {...(props.sourceType === undefined ? {} : { sourceType: props.sourceType })}
        aria-label={messages.download.replace("{filename}", () => filename)} />
    </InternalFile.Root>;
  }
  return <InternalFile type="file" status={{ type: "complete" }} {...props} />;
}

export type ConversationTooltipIconButtonProps = import("@base-ui/react/button").Button.Props & {
  tooltip: string;
  side?: "top" | "bottom" | "left" | "right";
  variant?: "default" | "outline" | "secondary" | "ghost" | "destructive" | "link" | null | undefined;
  size?: "default" | "xs" | "sm" | "lg" | "icon" | "icon-xs" | "icon-sm" | "icon-lg" | null | undefined;
};

export function ConversationTooltipIconButton(
  props: Readonly<ConversationTooltipIconButtonProps>,
) {
  return <InternalTooltipIconButton {...props} />;
}

export function ConversationActionBarRoot({
  children,
}: Readonly<{ children?: ReactNode }>) {
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="not-last"
      className="aui-assistant-action-bar-root text-muted-foreground animate-in fade-in col-start-3 row-start-2 -ms-1 flex gap-1 duration-200"
    >
      {children}
    </ActionBarPrimitive.Root>
  );
}

export function ConversationActionCopy({
  children,
}: Readonly<{ children: ReactElement }>) {
  return <ActionBarPrimitive.Copy asChild>{children}</ActionBarPrimitive.Copy>;
}

export function ConversationActionReload({
  children,
}: Readonly<{ children: ReactElement }>) {
  return <ActionBarPrimitive.Reload asChild>{children}</ActionBarPrimitive.Reload>;
}

export function ConversationActionExportMarkdown({
  children,
}: Readonly<{ children: ReactElement }>) {
  return (
    <ActionBarPrimitive.ExportMarkdown asChild>
      {children}
    </ActionBarPrimitive.ExportMarkdown>
  );
}

export function ConversationCanonicalCopyAction() {
  const localeMessages = useLocale();
  return (
    <ConversationActionCopy>
      <ConversationTooltipIconButton tooltip={localeMessages.common.copy}>
        <ConversationIf condition={(state) => state.message.isCopied}>
          <CheckIcon
            data-slot="copy-action-copied"
            className="animate-in zoom-in-50 fade-in duration-200 ease-out"
          />
        </ConversationIf>
        <ConversationIf condition={(state) => !state.message.isCopied}>
          <CopyIcon
            data-slot="copy-action-idle"
            className="animate-in zoom-in-75 fade-in duration-150"
          />
        </ConversationIf>
      </ConversationTooltipIconButton>
    </ConversationActionCopy>
  );
}

export function ConversationCanonicalReloadAction() {
  const localeMessages = useLocale();
  return (
    <ConversationActionReload>
      <ConversationTooltipIconButton tooltip={localeMessages.common.refresh}>
        <RefreshCwIcon />
      </ConversationTooltipIconButton>
    </ConversationActionReload>
  );
}

export function ConversationCanonicalExportMarkdownAction() {
  const localeMessages = useLocale();
  return (
    <ConversationActionExportMarkdown>
      <ConversationTooltipIconButton tooltip={localeMessages.conversation.exportMarkdown} type="button">
        <DownloadIcon />
      </ConversationTooltipIconButton>
    </ConversationActionExportMarkdown>
  );
}

export interface ConversationBranchPickerProps
  extends Omit<ComponentProps<"div">, "children"> {
  asChild?: boolean;
  render?: ReactElement | undefined;
  hideWhenSingleBranch?: boolean | undefined;
  previousLabel?: string | undefined;
  nextLabel?: string | undefined;
}

export function ConversationBranchPicker({
  className,
  nextLabel,
  previousLabel,
  ...rest
}: Readonly<ConversationBranchPickerProps>) {
  const localeMessages = useLocale();
  nextLabel ??= localeMessages.common.next;
  previousLabel ??= localeMessages.common.previous;
  return (
    <BranchPickerPrimitive.Root
      hideWhenSingleBranch
      className={cn(
        "aui-branch-picker-root text-muted-foreground -ms-2 me-2 inline-flex items-center text-xs",
        className,
      )}
      {...rest}
    >
      <BranchPickerPrimitive.Previous asChild>
        <ConversationTooltipIconButton tooltip={previousLabel}>
          <ChevronLeftIcon />
        </ConversationTooltipIconButton>
      </BranchPickerPrimitive.Previous>
      <span className="aui-branch-picker-state font-medium">
        <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
      </span>
      <BranchPickerPrimitive.Next asChild>
        <ConversationTooltipIconButton tooltip={nextLabel}>
          <ChevronRightIcon />
        </ConversationTooltipIconButton>
      </BranchPickerPrimitive.Next>
    </BranchPickerPrimitive.Root>
  );
}

export function ConversationCanonicalMessageError() {
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root data-slot="agent-ui-message-error" className="aui-message-error-root border-destructive bg-destructive/10 text-destructive dark:bg-destructive/5 mt-2 rounded-md border p-3 text-sm">
        <ErrorPrimitive.Message data-slot="agent-ui-message-error-text" className="aui-message-error-message line-clamp-2" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
}

export function ConversationMarkdownText() {
  return <div data-slot="agent-ui-markdown"><InternalMarkdownText /></div>;
}

export function ConversationReasoning() {
  return <InternalReasoning {...({} as ComponentProps<typeof InternalReasoning>)} />;
}

export { ConversationCanonicalReasoningGroup, type ConversationCanonicalReasoningGroupProps } from "./plugins/reasoning/adapters/presentation/reasoning.js";
export { ConversationCanonicalToolGroup, type ConversationCanonicalToolGroupProps } from "./plugins/tool-group/adapters/presentation/tool-group.js";

export interface ConversationThreadListGroup {
  /** Stable upstream date bucket; presentation locale does not change its identity. */
  id: string;
  label: string;
  indices: number[];
}

/** Read-only list metadata; callbacks never change the canonical Thread state. */
export interface ConversationThreadListEntry {
  readonly id: string;
  readonly title?: string | undefined;
  readonly status?: 'regular' | 'archived' | 'new' | 'deleted' | undefined;
  readonly lastMessageAt?: Date | undefined;
  readonly custom?: Readonly<Record<string, unknown>> | undefined;
  readonly isActive?: boolean | undefined;
  readonly isRunning?: boolean | undefined;
}

export interface ConversationThreadListMenuItem {
  readonly key: string;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly danger?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onClick?: ((item: ConversationThreadListEntry) => void | Promise<void>) | undefined;
}

export type ConversationThreadListMenu = (
  defaultItems: readonly ConversationThreadListMenuItem[],
  item: ConversationThreadListEntry,
) => readonly ConversationThreadListMenuItem[];

export type ConversationThreadListEmpty =
  | ReactNode
  | ((context: { readonly isSearching: boolean }) => ReactNode);

export interface ConversationThreadListOptions {
  /** Omitted: keep Today / Yesterday / Earlier. Called for regular rows only. */
  groupBy?: ((item: ConversationThreadListEntry, context: { /** Current local day start; refreshed at midnight. */ readonly now: Date }) => string) | undefined;
  /** Group order and localized headings. Unlisted groups follow in first-seen order, using their ID as the heading. */
  groups?: readonly { readonly id: string; readonly label: string }[] | undefined;
  /** Sort within each group (and the archive section); omitted: keep the existing order. */
  sortCompare?: ((a: ConversationThreadListEntry, b: ConversationThreadListEntry) => number) | undefined;
}

export interface ConversationThreadListGroups {
  threadIds: readonly string[];
  filteredIndices: readonly number[];
  groups: readonly ConversationThreadListGroup[] | null;
}

export function useConversationThreadListGroups(
  searchQuery = "",
  options: ConversationThreadListOptions = {},
): ConversationThreadListGroups {
  return useInternalConversationThreadListGroups(searchQuery, options) as unknown as ConversationThreadListGroups;
}

export function ConversationThreadListItem(props: ConversationThreadListItemProps = {}) {
  return <ConversationThreadListItemComposition {...props} />;
}

export const ConversationThreadListNew = forwardRef<
  HTMLButtonElement,
  Readonly<React.ComponentPropsWithoutRef<"button"> & { labelClassName?: string }>
>(function ConversationThreadListNew(props, ref) {
  const messages = useLocale("threadList");
  const label = props.children ?? messages.newThread;
  return <InternalConversationThreadListNew {...props} ref={ref}>{typeof label === "string" || typeof label === "number" ? <>
    <PlusIcon data-slot="aui_thread-list-new-icon" className="size-4 shrink-0" />
    <span data-agent-ui-owned="" data-slot="aui_thread-list-new-label" className={cn("whitespace-nowrap", props.labelClassName)}>{label}</span>
  </> : label}</InternalConversationThreadListNew>;
});

export function ConversationThreadListRoot(
  props: Readonly<React.ComponentProps<"div">>,
) {
  return <InternalConversationThreadListRoot {...(props as ComponentProps<typeof InternalConversationThreadListRoot>)} />;
}

export function ConversationThreadListSearch(
  props: Readonly<React.ComponentProps<"input"> & {
    value: string;
    onValueChange: (value: string) => void;
  }>,
) {
  const messages = useLocale("threadList");
  return <InternalConversationThreadListSearch {...props} clearLabel={messages.clearSearch} placeholder={props.placeholder ?? messages.search} aria-label={props["aria-label"] ?? messages.search} />;
}

export function ConversationThreadListItemByIndex({
  index,
  archived,
  components,
}: Readonly<{
  index: number;
  archived?: boolean;
  components?: { ThreadListItem?: ComponentType };
}>) {
  return (
    <InternalConversationThreadListPrimitive.ItemByIndex
      index={index}
      archived={archived}
      components={components as never}
    />
  );
}

export interface ConversationAgentPlanProps
  extends Omit<React.ComponentProps<"div">, "children" | "steps" | "activeIndex"> {
  title?: string | undefined;
  steps: readonly (string | ConversationAgentPlanStep)[];
  activeIndex: number;
}

export interface ConversationAgentPlanStep {
  id?: string | undefined;
  label: string;
  description?: string | undefined;
}

export function AgentPlan(props: Readonly<ConversationAgentPlanProps>) {
  return <InternalAgentPlan {...(props as ComponentProps<typeof InternalAgentPlan>)} />;
}

export type ConversationAgentStatusState = "working" | "waiting" | "done";

export interface ConversationAgentStatusProps
  extends Omit<React.ComponentProps<"div">, "children" | "state" | "label" | "elapsed"> {
  state: ConversationAgentStatusState;
  label: string;
  elapsed?: string;
}

export function AgentStatus(props: Readonly<ConversationAgentStatusProps>) {
  return <InternalAgentStatus {...(props as ComponentProps<typeof InternalAgentStatus>)} />;
}

/** Stable facade for the upstream thread task summary. */
export function ConversationAgentStatus({
  className,
}: Readonly<{ className?: string }>) {
  return (
    <InternalTaskAgentStatus
      {...(className === undefined ? {} : { className })}
    />
  );
}

/** Stable facade for the upstream thread task tray. */
export function ConversationTaskTray({
  className,
}: Readonly<{ className?: string }>) {
  return (
    <InternalTaskTray {...(className === undefined ? {} : { className })} />
  );
}

/**
 * Product-owned transcript seam around the unchanged upstream TaskCard shell.
 * Plugins consume canonical nested messages through this facade.
 */
export function ConversationTaskGroup({
  group,
  className,
}: Readonly<{
  group: unknown;
  className?: string;
}>) {
  return (
    <InternalTaskGroup
      group={group as ComponentProps<typeof InternalTaskGroup>["group"]}
      components={taskTranscriptComponents}
      {...(className === undefined ? {} : { className })}
    />
  );
}

const taskTranscriptComponents = {
  Text: ConversationMarkdownText,
  Reasoning: ConversationReasoning,
  Error: ConversationCanonicalMessageError,
};

export interface ConversationSubagentItem {
  name: string;
  model: string;
}

export interface ConversationSubagentListProps
  extends Omit<React.ComponentProps<"div">, "children" | "agents" | "completedCount" | "progress" | "showSummary" | "summaryAgent"> {
  agents: readonly ConversationSubagentItem[];
  completedCount: number;
  progress: readonly number[];
  showSummary: boolean;
  summaryAgent: ConversationSubagentItem;
}

export function SubagentList(props: Readonly<ConversationSubagentListProps>) {
  return <InternalSubagentList {...(props as ComponentProps<typeof InternalSubagentList>)} />;
}

export interface JobProgressStage {
  name: string;
  weight: number;
  description?: string | undefined;
}

export interface ConversationJobOutcome {
  status: "success" | "partial" | "failed" | "cancelled";
  summary?: string | undefined;
}

/** @deprecated Use the product-owned ConversationJobOutcome name. */
export type ConversationJobProgressOutcome = ConversationJobOutcome;

export interface JobProgressProps
  extends Omit<
    React.ComponentProps<"div">,
    "children" | "title" | "stages" | "stageIndex" | "stageProgress" | "eta" | "onCancel" | "outcome" | "elapsedMs"
  > {
  title: string;
  stages: readonly JobProgressStage[];
  stageIndex: number;
  stageProgress: number;
  eta?: string | undefined;
  onCancel?: (() => void) | undefined;
  outcome?: ConversationJobOutcome | undefined;
  elapsedMs?: number | undefined;
}

/** Stable facade for the official assistant-ui standalone JobProgress Element. */
export function JobProgress(props: Readonly<JobProgressProps>) {
  const { eta = "", ...facadeProps } = props;
  return (
    <InternalJobProgress
      {...(facadeProps as ComponentProps<typeof InternalJobProgress>)}
      eta={eta}
    />
  );
}

export function useConversationNavigation(): ConversationNavigation {
  const runtime = useAui();
  return {
    switchToThread: (threadId) => Promise.resolve(runtime.threads.switchToThread(threadId)),
    switchToNewThread: () => Promise.resolve(runtime.threads.switchToNewThread()),
    reloadCurrentThread: () => runtime.threads.reloadMainThread(),
  };
}

export interface ConversationActions {
  /** Completes navigation; history loading status remains owned by the active Runtime. */
  selectConversation(id: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  renameConversation(id: string, title: string): Promise<void>;
  archiveConversation(id: string): Promise<void>;
  unarchiveConversation(id: string): Promise<void>;
}

/** Awaitable operations on the existing canonical conversation Runtime. */
export function useConversationActions(): ConversationActions {
  const runtime = useAui();
  return useMemo(() => {
    const actions = () => {
      // The pinned store's UI methods return void and consume rejections.
      // Resolve its existing Runtime here so callers can await the real operation.
      const value = runtime.threads.__internal_getAssistantRuntime?.().threads;
      if (value === undefined) throw new Error("CONVERSATION_ACTIONS_UNAVAILABLE");
      return value;
    };
    return {
      selectConversation: async (id: string) => { await actions().switchToThread(id); },
      deleteConversation: async (id: string) => { await actions().getItemById(id).delete(); },
      renameConversation: async (id: string, title: string) => { await actions().getItemById(id).rename(title); },
      archiveConversation: async (id: string) => { await actions().getItemById(id).archive(); },
      unarchiveConversation: async (id: string) => { await actions().getItemById(id).unarchive(); },
    };
  }, [runtime]);
}

/** Message lifecycle as observed from the existing conversation runtime. */
export type ConversationMessageStatus =
  | { readonly type: 'running' }
  | { readonly type: 'requires-action'; readonly reason: 'tool-calls' | 'interrupt' }
  | { readonly type: 'complete'; readonly reason: 'stop' | 'unknown' }
  | {
      readonly type: 'incomplete';
      readonly reason: 'cancelled' | 'tool-calls' | 'length' | 'content-filter' | 'other' | 'error';
      readonly error?: unknown;
    };

/** Readonly content data. Application payloads and additional extension fields require narrowing. */
export type ConversationMessageContentPart = Readonly<Record<string, unknown>> & (
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'reasoning'; readonly text: string }
  | { readonly type: 'image'; readonly image: string; readonly filename?: string }
  | {
      readonly type: 'file';
      readonly data: string;
      readonly mimeType: string;
      readonly filename?: string;
      readonly sourceType?: 'url' | 'id';
    }
  | { readonly type: 'source'; readonly sourceType: 'url'; readonly id: string; readonly url: string; readonly title?: string }
  | {
      readonly type: 'source';
      readonly sourceType: 'document';
      readonly id: string;
      readonly title: string;
      readonly mediaType: string;
      readonly filename?: string;
      readonly url?: undefined;
    }
  | { readonly type: 'data'; readonly name: string; readonly data: unknown }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly args: unknown;
      readonly argsText: string;
      readonly result?: unknown;
      readonly isError?: boolean | undefined;
      readonly isPreliminary?: boolean | undefined;
      readonly messages?: readonly ConversationMessage[];
    }
  | { readonly type: 'audio'; readonly audio: { readonly data: string; readonly format: 'mp3' | 'wav' } }
  | { readonly type: 'generative-ui'; readonly spec: { readonly root: unknown } }
);

export type ConversationPartStatus =
  | { readonly type: 'running' | 'complete' }
  | { readonly type: 'requires-action'; readonly reason: 'tool-calls' | 'interrupt' }
  | {
      readonly type: 'incomplete';
      readonly reason: 'cancelled' | 'tool-calls' | 'length' | 'content-filter' | 'other' | 'error';
      readonly error?: unknown;
    };

/** Current rendered content, with location only when it belongs to the current message. */
export type ConversationPartState = ConversationMessageContentPart & {
  readonly status: ConversationPartStatus;
  readonly messageId: string | undefined;
  /** Zero-based position in message.content, never a group-relative position. */
  readonly index: number | undefined;
};

/** A content part with its canonical status and confirmed location in a message. */
export type ConversationMessagePartState = ConversationPartState & {
  readonly messageId: string;
  readonly index: number;
};

/** Readonly application view; the canonical Runtime message remains unchanged. */
export interface ConversationMessageView extends ConversationMessage {
  readonly createdAt: Date;
  readonly content: readonly ConversationMessageContentPart[];
  /** User and system messages may have no generation status. */
  readonly status?: ConversationMessageStatus;
  readonly metadata: { readonly custom: Readonly<Record<string, unknown>>; readonly [key: string]: unknown };
  /** The run that created this answer; historical records must supply metadata.custom.runId. */
  readonly runId: string | undefined;
  readonly speaker: MessageSpeaker | null | undefined;
}

/** Available only inside a message renderer; position and UI flags belong to that message. */
export interface ConversationMessageState extends ConversationMessageView {
  readonly parts: readonly ConversationMessagePartState[];
  readonly parentId: string | null;
  readonly index: number;
  readonly isLast: boolean;
  readonly branchNumber: number;
  readonly branchCount: number;
  readonly isCopied: boolean;
  readonly isHovering: boolean;
  readonly composer: ConversationMessageEditState;
}

/** The existing message edit draft, separate from the thread's new-message draft. */
export interface ConversationMessageEditState {
  readonly isEditing: boolean;
  readonly text: string;
  readonly canSend: boolean;
  readonly isEmpty: boolean;
}

export interface ConversationMessageReloadOptions {
  readonly runConfig?: { readonly custom?: Record<string, unknown> };
}

export type ConversationMessageBranchTarget =
  | { readonly position: 'previous' | 'next'; readonly branchId?: never }
  | { readonly branchId: string; readonly position?: never };

export interface ConversationMessageFeedback {
  readonly type: 'positive' | 'negative';
  readonly comment?: string;
}

/** Message operations reject when their original conversation scope has changed. */
export interface ConversationMessageController {
  getSnapshot(): ConversationMessageState;
  beginEdit(): void;
  setEditText(text: string): void;
  /** Dispatch the existing edit composer; observe run state for the outcome. */
  saveEdit(): void;
  cancelEdit(): void;
  /** Dispatch regeneration of this assistant message, not its entire response group. */
  reload(options?: ConversationMessageReloadOptions): void;
  switchToBranch(target: ConversationMessageBranchTarget): void;
  submitFeedback(feedback: ConversationMessageFeedback): void;
}

export interface ConversationThreadCapabilities {
  readonly switchToBranch: boolean;
  readonly switchBranchDuringRun: boolean;
  readonly edit: boolean;
  readonly reload: boolean;
  readonly refetchThread: boolean;
  readonly delete: boolean;
  readonly cancel: boolean;
  readonly speech: boolean;
  readonly dictation: boolean;
  readonly voice: boolean;
  readonly attachments: boolean;
  readonly feedback: boolean;
  readonly queue: boolean;
  readonly answerToolCall: boolean;
}

const conversationCapabilityKeys = [
  'switchToBranch', 'switchBranchDuringRun', 'edit', 'reload', 'refetchThread', 'delete', 'cancel',
  'speech', 'dictation', 'voice', 'attachments', 'feedback', 'queue', 'answerToolCall',
] as const satisfies readonly (keyof ConversationThreadCapabilities)[];

export interface ConversationThreadSuggestion {
  readonly title?: string;
  readonly label?: string;
  readonly prompt: string;
}

export interface ConversationThreadSnapshot {
  /** Identity of this rendered thread, which may differ from threads.mainThreadId. */
  readonly threadId?: string | undefined;
  messages: readonly ConversationMessageView[];
  state?: unknown;
  isRunning: boolean;
  isEmpty: boolean;
  isLoading: boolean;
  isDisabled: boolean;
  isSendDisabled: boolean;
  hasEarlier: boolean;
  isLoadingEarlier: boolean;
  canResume?: boolean | undefined;
  capabilities: ConversationThreadCapabilities;
  suggestions: readonly ConversationThreadSuggestion[];
}

interface ConversationThreadEvent { readonly threadId: string }
interface ConversationMessageEvent extends ConversationThreadEvent { readonly messageId: string }
interface ConversationComposerEvent extends ConversationThreadEvent { readonly messageId?: string }

/** Frontend runtime events; application business events use their existing schema-based API. */
export interface ConversationEventMap {
  'thread.runStart': ConversationThreadEvent;
  /** A run ended, including cancellation and failure. Inspect state to determine the outcome. */
  'thread.runEnd': ConversationThreadEvent;
  'thread.cancelRun': ConversationThreadEvent;
  'thread.initialize': ConversationThreadEvent;
  'thread.voiceStarted': ConversationThreadEvent;
  'thread.modelContextUpdate': ConversationThreadEvent;
  'thread.historyWriteError': ConversationThreadEvent & {
    readonly operation: 'append' | 'update' | 'delete'; readonly messageIds: readonly string[]; readonly message: string;
  };
  'thread.toolApprovalAnswered': ConversationMessageEvent & {
    readonly toolCallId: string; readonly toolName: string; readonly approved: boolean;
  };
  'message.reload': ConversationMessageEvent;
  'message.branchSwitched': ConversationMessageEvent;
  'message.copied': ConversationMessageEvent;
  'message.speak': ConversationMessageEvent;
  'message.error': ConversationMessageEvent & { readonly reason: 'error' };
  'composer.send': ConversationComposerEvent & {
    readonly chars: number; readonly attachments: number; readonly suggestion?: boolean;
  };
  'composer.attachmentAdd': ConversationComposerEvent & { readonly contentType?: string };
  'composer.attachmentAddError': ConversationComposerEvent & {
    readonly attachmentId?: string; readonly reason: 'no-adapter' | 'not-accepted' | 'adapter-error';
    readonly message: string; readonly contentType?: string;
  };
  'composer.cancel': ConversationThreadEvent;
  'composer.textChange': ConversationComposerEvent & {
    readonly text: string; readonly origin: 'user' | 'recall' | 'send' | 'return' | 'reset' | 'external';
  };
  'threads.selectionChanged': ConversationThreadEvent & { readonly previousThreadId: string };
}

export interface ConversationEventOptions {
  /** Default: the event's source in the current rendering context. All: the runtime's root event scope. */
  readonly scope?: 'current' | 'all';
}

function conversationEventSelector<K extends keyof ConversationEventMap>(event: K, options?: ConversationEventOptions) {
  return options?.scope === 'all' ? { scope: '*' as const, event } : event;
}

/** Automatically releases the subscription on unmount and invokes the latest listener closure. */
export function useConversationEvent<K extends keyof ConversationEventMap>(
  event: K, listener: (payload: ConversationEventMap[K]) => void, options?: ConversationEventOptions,
): void {
  useInternalConversationEvent(conversationEventSelector(event, options), listener);
}

export interface ConversationThreadController {
  getSnapshot(): ConversationThreadSnapshot;
  subscribe(listener: () => void): () => void;
  /** Omit the id only inside a message renderer. Returned handles keep their original target. */
  message(messageId?: string): ConversationMessageController;
}

function subscribeToNoConversationUpdates(): () => void {
  return () => {};
}

/** Without a selector, returns an imperative handle without subscribing to data. */
export function useConversation(): ConversationThreadController;
/** Subscribes to the selected value, compared with Object.is. Select stable fields. */
export function useConversation<T>(selector: (state: ConversationState) => T): T;
export function useConversation<T>(
  selector: ((state: ConversationState) => T) | undefined,
): ConversationThreadController | T;
export function useConversation<T>(
  selector?: (state: ConversationState) => T,
): ConversationThreadController | T {
  const runtime = useAui();
  const metadataSource = useContext(ConversationMessageMetadataContext);
  const toolResults = useContext(ConversationToolOutputContext);
  const { controller, state } = useMemo(() => {
    let snapshot: ConversationThreadSnapshot | undefined;
    let sourceMessages: ReturnType<typeof runtime.thread.getState>['messages'] | undefined;
    let projectedMessages: readonly ConversationMessageView[] | undefined;
    let metadataRevision = -1;
    let toolResultRevision = -1;
    type ProjectedMessage = ConversationMessageMetadataTarget & Pick<ConversationMessageView, 'speaker' | 'runId'>;
    const projected = new WeakMap<ConversationMessageMetadataTarget, { custom: Readonly<Record<string, unknown>> | undefined; content: ThreadMessage['content']; value: ProjectedMessage }>();
    const speakers = new WeakMap<object, Map<string, ConversationMessageView['speaker']>>();
    let partSnapshot: {
      source: ReturnType<typeof runtime.part.getState>;
      content: ThreadMessage['content'][number] | undefined;
      value: ConversationPartState;
    } | undefined;
    const readThreadId = (): string | undefined => {
      const thread = runtime.thread;
      const native = thread.__internal_getRuntime?.();
      if (native) return native.getState().threadId;
      return thread.source === 'threads' && thread.query.type === 'main'
        ? runtime.optional.threads?.getState().mainThreadId : undefined;
    };
    const projectMessage = <TMessage extends ThreadMessage>(message: TMessage): TMessage & Pick<ConversationMessageView, 'speaker' | 'runId'> => {
      const custom = metadataSource?.read(message) ?? message.metadata?.custom;
      const presented = toolResults?.readMessage(message) ?? message;
      const cached = projected.get(message);
      if (cached && cached.custom === custom && cached.content === presented.content) return cached.value as TMessage & Pick<ConversationMessageView, 'speaker' | 'runId'>;
      const identity = message.createdAt instanceof Date ? message.createdAt : message;
      let messageSpeakers = speakers.get(identity);
      if (!messageSpeakers) { messageSpeakers = new Map(); speakers.set(identity, messageSpeakers); }
      const speaker = parseMessageSpeaker(custom?.speaker, messageSpeakers.get(message.id));
      messageSpeakers.set(message.id, speaker);
      const value = { ...presented,
        ...(custom !== undefined && custom !== message.metadata?.custom ? { metadata: { ...message.metadata, custom } } : {}),
        runId: typeof custom?.runId === 'string' && custom.runId.trim() ? custom.runId : undefined,
        speaker,
      };
      projected.set(message, { custom, content: presented.content, value });
      return value;
    };
    type NativeMessageState = ReturnType<typeof runtime.message.getState>;
    const messageStates = new WeakMap<object, ConversationMessageState>();
    const messageParts = new WeakMap<NativeMessageState['parts'], {
      content: ThreadMessage['content']; messageId: string; value: readonly ConversationMessagePartState[];
    }>();
    const projectMessageState = (message: NativeMessageState): ConversationMessageState => {
      const presented = projectMessage(message);
      const cached = messageStates.get(presented);
      if (cached) return cached;
      const value: ConversationMessageState = {
        ...presented,
        get parts() {
          const cached = messageParts.get(message.parts);
          if (cached?.content === presented.content && cached.messageId === message.id) return cached.value;
          const parts = message.parts.map((source, index): ConversationMessagePartState => {
            const content = presented.content[index];
            const part = source.type === 'tool-call' && content?.type === 'tool-call'
              ? { ...source, ...content } : source;
            return { ...part, status: source.status, messageId: message.id, index };
          });
          messageParts.set(message.parts, { content: presented.content, messageId: message.id, value: parts });
          return parts;
        },
      };
      messageStates.set(presented, value);
      return value;
    };
    const getSnapshot = (): ConversationThreadSnapshot => {
      const current = runtime.thread.getState();
      const threadId = readThreadId();
      const revision = metadataSource?.getRevision() ?? 0;
      const outputRevision = toolResults?.getRevision() ?? 0;
      if (sourceMessages !== current.messages || metadataRevision !== revision || toolResultRevision !== outputRevision) {
        const next: readonly ConversationMessageView[] = current.messages.map(projectMessage);
        if (!projectedMessages || projectedMessages.length !== next.length || next.some((message, index) => message !== projectedMessages?.[index])) {
          projectedMessages = next;
        }
        sourceMessages = current.messages;
        metadataRevision = revision;
        toolResultRevision = outputRevision;
      }
      const messages = projectedMessages!;
      const previousCapabilities = snapshot?.capabilities;
      const capabilities = previousCapabilities && conversationCapabilityKeys.every(key => previousCapabilities[key] === current.capabilities[key])
        ? previousCapabilities : { ...current.capabilities };
      if (snapshot === undefined || snapshot.threadId !== threadId || snapshot.messages !== messages ||
        !Object.is(snapshot.state, current.state) || snapshot.isRunning !== current.isRunning ||
        snapshot.isEmpty !== current.isEmpty || snapshot.isLoading !== current.isLoading ||
        snapshot.isDisabled !== current.isDisabled || snapshot.isSendDisabled !== current.isSendDisabled ||
        snapshot.hasEarlier !== current.hasEarlier || snapshot.isLoadingEarlier !== current.isLoadingEarlier ||
        snapshot.canResume !== current.canResume || snapshot.capabilities !== capabilities || snapshot.suggestions !== current.suggestions) {
        snapshot = {
          ...(threadId === undefined ? {} : { threadId }),
          messages,
          ...(current.state === undefined ? {} : { state: current.state }),
          isRunning: current.isRunning,
          isEmpty: current.isEmpty, isLoading: current.isLoading,
          isDisabled: current.isDisabled, isSendDisabled: current.isSendDisabled,
          hasEarlier: current.hasEarlier, isLoadingEarlier: current.isLoadingEarlier,
          ...(current.canResume === undefined ? {} : { canResume: current.canResume }),
          capabilities, suggestions: current.suggestions,
        };
      }
      return snapshot;
    };
    const optional: ConversationOptionalState = {
      get thread() { return runtime.optional.thread ? getSnapshot() : undefined; },
      get message() { return runtime.optional.message ? state.message : undefined; },
      get part() { return runtime.optional.part ? state.part : undefined; },
      get threads() { return runtime.optional.threads?.getState(); },
      get threadListItem() { return runtime.optional.threadListItem?.getState(); },
    };
    const state: ConversationState = {
      optional,
      get thread() {
        return getSnapshot();
      },
      get message() {
        return projectMessageState(runtime.message.getState());
      },
      get part() {
        const source = runtime.part.getState();
        const message = runtime.optional.message?.getState();
        const position = message?.parts.indexOf(source) ?? -1;
        const index = position >= 0 ? position : undefined;
        const messageId = index === undefined ? undefined : message?.id;
        const content = index === undefined || !message ? undefined : projectMessage(message).content[index];
        if (partSnapshot?.source === source && partSnapshot.content === content &&
          partSnapshot.value.messageId === messageId && partSnapshot.value.index === index) {
          return partSnapshot.value;
        }
        const presented = source.type === 'tool-call' && content?.type === 'tool-call'
          ? { ...source, ...content } : source;
        const value: ConversationPartState = { ...presented, status: source.status, messageId, index };
        partSnapshot = { source, content, value };
        return value;
      },
      get threads() {
        return runtime.threads.getState();
      },
      get threadListItem() {
        return runtime.threadListItem.getState();
      },
    };
    const subscribe = (listener: () => void) => {
      const stopRuntime = runtime.subscribe(listener);
      const stopMetadata = metadataSource?.subscribe(listener);
      const stopToolResults = toolResults?.subscribe(listener);
      return () => { stopRuntime(); stopMetadata?.(); stopToolResults?.(); };
    };
    const messageControllers = new Map<string, ConversationMessageController>();
    const message = (messageId?: string): ConversationMessageController => {
      let id: string;
      if (messageId === undefined) {
        const current = runtime.message.getState();
        const belongs = runtime.thread.getState().messages.some(item => item.id === current.id
          && item.createdAt === current.createdAt && item.content === current.content);
        if (!belongs) throw new Error('CONVERSATION_MESSAGE_SCOPE_CHANGED');
        id = current.id;
      } else {
        id = messageId;
      }
      const owner = readThreadId();
      if (owner === undefined) throw new Error('CONVERSATION_MESSAGE_SCOPE_UNAVAILABLE');
      const key = JSON.stringify([owner, id]);
      const cached = messageControllers.get(key);
      if (cached) return cached;
      const owned = () => {
        if (readThreadId() !== owner) throw new Error('CONVERSATION_MESSAGE_SCOPE_CHANGED');
        return runtime.thread.message({ id });
      };
      owned();
      const value: ConversationMessageController = {
        getSnapshot: () => projectMessageState(owned().getState()),
        beginEdit: () => owned().composer().beginEdit(),
        setEditText: text => owned().composer().setText(text),
        saveEdit: () => owned().composer().send(),
        cancelEdit: () => owned().composer().cancel(),
        reload: options => owned().reload(options),
        switchToBranch: target => owned().switchToBranch(target),
        submitFeedback: feedback => owned().submitFeedback(feedback),
      };
      messageControllers.set(key, value);
      return value;
    };
    return { controller: { getSnapshot, subscribe, message }, state };
  }, [runtime, metadataSource, toolResults]);
  const read = () => {
    if (selector === undefined) return controller;
    const selected = selector(state);
    if (selected === state || selected === state.optional) throw new Error("CONVERSATION_SELECTOR_MUST_SELECT_FIELD");
    return selected;
  };
  return useSyncExternalStore(
    selector === undefined ? subscribeToNoConversationUpdates : controller.subscribe,
    read,
    read,
  );
}

export interface ConversationNavigation {
  reloadCurrentThread(): Promise<void>;
  switchToThread(threadId: string): Promise<unknown>;
  switchToNewThread(): Promise<unknown>;
}

export type ConversationButtonVariant =
  | "default"
  | "outline"
  | "secondary"
  | "ghost"
  | "destructive"
  | "link";
export type ConversationButtonSize =
  | "default"
  | "xs"
  | "sm"
  | "lg"
  | "icon"
  | "icon-xs"
  | "icon-sm"
  | "icon-lg";

export const Button = forwardRef<
  HTMLButtonElement,
  Readonly<React.ComponentPropsWithoutRef<"button"> & {
    variant?: ConversationButtonVariant;
    size?: ConversationButtonSize;
  }>
>(function Button({ variant, size, ...props }, ref) {
  return (
    <InternalButton
      {...props}
      ref={ref}
      {...(variant === undefined ? {} : { variant })}
      {...(size === undefined ? {} : { size })}
    />
  );
});

export type ConversationBadgeVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "outline"
  | "ghost"
  | "link";

export function Badge({
  variant,
  ...props
}: Readonly<React.ComponentProps<"span"> & {
  variant?: ConversationBadgeVariant;
}>) {
  return (
    <InternalBadge
      {...props}
      data-agent-ui-owned=""
      {...(variant === undefined ? {} : { variant })}
    />
  );
}

export const Input = forwardRef<HTMLInputElement, Readonly<React.ComponentPropsWithoutRef<"input">>>(
  function Input(props, ref) {
    return <InternalInput {...props} ref={ref} data-agent-ui-owned="" />;
  },
);

export function Skeleton(props: Readonly<React.ComponentProps<"div">>) {
  return <InternalSkeleton {...props} />;
}

export interface ConversationCollapsibleProps
  extends React.ComponentProps<"div"> {
  open?: boolean;
  onOpenChange?: ((open: boolean) => void) | undefined;
}

export function Collapsible(props: Readonly<ConversationCollapsibleProps>) {
  return <InternalCollapsible {...(props as ComponentProps<typeof InternalCollapsible>)} />;
}

export function CollapsibleTrigger(
  props: Readonly<React.ComponentProps<"button">>,
) {
  return <InternalCollapsibleTrigger {...(props as ComponentProps<typeof InternalCollapsibleTrigger>)} />;
}

export function CollapsibleContent(
  props: Readonly<React.ComponentProps<"div">>,
) {
  return <InternalCollapsibleContent {...(props as ComponentProps<typeof InternalCollapsibleContent>)} />;
}

export function TooltipProvider(
  props: Readonly<React.ComponentProps<"div"> & { delay?: number }>,
) {
  return <InternalTooltipProvider {...(props as ComponentProps<typeof InternalTooltipProvider>)} />;
}

/** Response APIs are separate from the existing message-scoped actions. */
import {
  CanonicalAssistantResponseFooter,
  ResponseActionBarRoot,
  ResponseBranchPicker,
  CanonicalResponseCopyAction,
  CanonicalResponseFeedbackActions,
  CanonicalResponseReloadAction,
  CanonicalResponseExportMarkdownAction,
} from "./internal/composable-thread.js";
import { useAssistantResponseRuntime } from "./internal/assistant-response-runtime.js";
export const ConversationCanonicalAssistantResponseFooter: ComponentType = CanonicalAssistantResponseFooter;
export type ConversationResponseActionBarProps = ComponentProps<"div"> & {
  asChild?: boolean; render?: ReactElement; hideWhenRunning?: boolean;
  autohide?: "always" | "not-last" | "never";
  autohideFloat?: "always" | "single-branch" | "never";
};
export type ConversationResponseBranchPickerProps = ComponentProps<"div"> & {
  hideWhenSingleBranch?: boolean;
  previousProps?: Partial<Omit<ConversationTooltipIconButtonProps, "children">>;
  nextProps?: Partial<Omit<ConversationTooltipIconButtonProps, "children">>;
};
export const ConversationResponseActionBarRoot: ComponentType<ConversationResponseActionBarProps> = ResponseActionBarRoot;
export const ConversationResponseBranchPicker: ComponentType<ConversationResponseBranchPickerProps> = ResponseBranchPicker;
export const ConversationCanonicalResponseFeedbackActions: ComponentType<{ likeButtonProps?: Partial<Omit<ConversationTooltipIconButtonProps, "tooltip" | "children">> & { icon?: ReactNode }; dislikeButtonProps?: Partial<Omit<ConversationTooltipIconButtonProps, "tooltip" | "children">> & { icon?: ReactNode } }> = CanonicalResponseFeedbackActions;
export const ConversationCanonicalResponseCopyAction: ComponentType<Omit<ConversationTooltipIconButtonProps, "tooltip" | "children"> & { icon?: ReactNode }> = CanonicalResponseCopyAction;
export const ConversationCanonicalResponseReloadAction: ComponentType<Omit<ConversationTooltipIconButtonProps, "tooltip" | "children"> & { icon?: ReactNode }> = CanonicalResponseReloadAction;
export type { ResponseExportMarkdownActionProps } from "./plugins/export-markdown-action/adapters/presentation/export-markdown-action.js";
export const ConversationCanonicalResponseExportMarkdownAction: ComponentType<import("./plugins/export-markdown-action/adapters/presentation/export-markdown-action.js").ResponseExportMarkdownActionProps> = CanonicalResponseExportMarkdownAction;
export interface ConversationTurnGroup {
  turnId: string;
  requestMessageId: string | null;
  assistantMessageIds: readonly string[];
  headAssistantMessageId: string;
  tailAssistantMessageId: string;
  headAssistantIndex: number;
  tailAssistantIndex: number;
}
export type ConversationAssistantResponseGroup = ConversationTurnGroup;
export interface ConversationResponseSnapshot {
  group: ConversationTurnGroup;
  text: string;
  isRunning: boolean;
  canReload: boolean;
  canSwitchBranch: boolean;
  branchNumber: number;
  branchCount: number;
}
export interface ConversationResponseRuntime {
  getSnapshot(): ConversationResponseSnapshot;
  subscribe(listener: () => void): () => void;
  reload(): void;
  switchToPreviousBranch(): void;
  switchToNextBranch(): void;
}
export function useResponse(): ConversationResponseRuntime;
export function useResponse<T>(selector: (snapshot: ConversationResponseSnapshot) => T): T;
export function useResponse<T>(selector?: (snapshot: ConversationResponseSnapshot) => T): ConversationResponseRuntime | T {
  return useAssistantResponseRuntime(selector);
}

import {
  InternalConversationQuoteLifecycleProvider,
  InternalConversationQuoteBlock,
  InternalConversationComposerQuotePreview,
  InternalConversationQuoteSelectionToolbar,
  useInternalConversationQuoteLifecycle,
} from "./internal/conversation-quote.js";
export function ConversationQuoteBlock(props: { text: string; messageId: string }): ReactElement {
  return <InternalConversationQuoteBlock {...props} />;
}
export function ConversationComposerQuotePreview(): ReactElement {
  const messages = useLocale("conversationQuote");
  return <InternalConversationComposerQuotePreview dismissLabel={messages.dismiss} />;
}
export function ConversationQuoteSelectionToolbar(): ReactElement | null {
  const messages = useLocale("conversationQuote");
  return <InternalConversationQuoteSelectionToolbar quoteLabel={messages.quote} />;
}
/** Composition seam for the canonical runtime's thread-bound quote cleanup. */
export function ConversationQuoteLifecycleProvider(props: { clearPendingQuote: () => void; children: ReactNode }): ReactElement {
  return <InternalConversationQuoteLifecycleProvider {...props} />;
}
export function useConversationQuoteLifecycle(): void {
  useInternalConversationQuoteLifecycle();
}

export interface ConversationMentionItem {
  id: string;
  type: string;
  label: string;
  description?: string;
  /** Project-owned candidate data; ignored by the default reference encoding. */
  data?: unknown;
}
export interface ConversationMentionSource {
  /** Optional cache identity for sources that publish changes while mounted. */
  cacheKey?: string | number;
  /** Notify cacheKey changes when the source object stays mounted. */
  subscribe?(listener: () => void): () => void;
  search(input: { query: string; signal: AbortSignal }): Promise<readonly ConversationMentionItem[]>;
}
export interface ConversationCommandBase {
  id: string;
  label: string;
  description?: string;
  disabled?: boolean;
  /** Project-owned command data; ignored by default selection handling. */
  data?: unknown;
}
export type ConversationSlashCommand =
  | (ConversationCommandBase & { mode: "action"; execute(): void | Promise<void> })
  | (ConversationCommandBase & { mode: "directive" });
export interface ConversationSlashCommandSource {
  getSnapshot(): readonly ConversationSlashCommand[];
  subscribe(listener: () => void): () => void;
}
export interface ConversationMentionTriggerProps {
  source?: ConversationMentionSource | undefined;
  debounceMs?: number | undefined;
  /** Replaces default insertion. Return replacement text, or null to remove the query.
   * Synchronous; may throw to leave the draft unchanged and show a localized error.
   */
  onSelect?: ConversationTriggerSelect<ConversationMentionItem> | undefined;
}
export interface ConversationCommandTriggerProps {
  source?: ConversationSlashCommandSource | undefined;
  /** Replaces both directive insertion and action execution. */
  onSelect?: ConversationTriggerSelect<ConversationSlashCommand> | undefined;
}
export type ConversationCommandRequestItem = ConversationCommandBase & { mode: 'directive' | 'action' };
export interface ConversationTriggerSelectionContext {
  readonly text: string;
  readonly range: { readonly start: number; readonly end: number };
}
export type ConversationTriggerSelect<T> = (item: T, context: ConversationTriggerSelectionContext) => string | null;
import { InternalConversationMentionTrigger, InternalConversationCommandTrigger } from "./internal/conversation-composer-triggers.js";
export function ConversationComposerMentionTrigger(props: ConversationMentionTriggerProps): ReactElement | null {
  const messages = useLocale("conversationTriggers");
  return <InternalConversationMentionTrigger {...props} labels={messages} />;
}
export function ConversationComposerCommandTrigger(props: ConversationCommandTriggerProps): ReactElement | null {
  const messages = useLocale("conversationTriggers");
  return <InternalConversationCommandTrigger {...props} labels={messages} />;
}

import { WebSearch as InternalWebSearch, RetrievalChunks as InternalRetrievalChunks } from "./internal/search-elements.js";
export interface WebSearchResult { title: string; domain: string; url?: string; snippet?: string }
export interface WebSearchProps extends Omit<React.ComponentProps<"div">, "children" | "query" | "results" | "searching" | "labels" | "visibleResults"> {
  visibleResults?: number | undefined;
  query: string;
  results: readonly WebSearchResult[];
  searching: boolean;
}
export function WebSearch(props: WebSearchProps): ReactElement {
  const messages = useLocale("searchTools");
  return <InternalWebSearch {...props} labels={{ searching: messages.searching, complete: messages.sources }} />;
}
export interface RetrievalChunk { id: string; source: string; locator: string; score: number; text: string }
export interface RetrievalChunksProps extends Omit<React.ComponentProps<"div">, "children" | "query" | "chunks" | "searching" | "labels" | "visibleCount"> {
  visibleCount?: number | undefined;
  query: string;
  chunks: readonly RetrievalChunk[];
  searching: boolean;
}
export function RetrievalChunks(props: RetrievalChunksProps): ReactElement {
  const messages = useLocale("searchTools");
  return <InternalRetrievalChunks {...props} labels={{ retrieving: messages.retrieving, complete: messages.passages, relevance: messages.relevance, score: messages.score }} />;
}

import { NativeSelect as InternalNativeSelect, NativeSelectOption as InternalNativeSelectOption } from "./internal/primitives/native-select.js";

/** Official shadcn native select; native menus stay within the browser. */
export function NativeSelect(props: Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "default" }) {
  return <InternalNativeSelect {...props} />;
}
export function NativeSelectOption(props: React.ComponentProps<"option">) {
  return <InternalNativeSelectOption {...props} />;
}

/** The existing response Footer owns menu placement and localized menu content. */
export function ConversationActionMoreMenu(props: { children: ReactNode }): ReactElement {
  const messages = useLocale("conversation");
  return <InternalConversationActionMoreMenu {...props} label={messages.moreActions} />;
}

export type ConversationActionMoreMenuItemProps = Omit<React.ComponentProps<"div">, "onSelect"> & {
  children: ReactNode; disabled?: boolean; asChild?: boolean; onSelect?: (event: Event) => void;
};
export function ConversationActionMoreMenuItem(props: ConversationActionMoreMenuItemProps): ReactElement {
  return <InternalConversationActionMoreMenuItem {...props} />;
}

export { AgentUILocaleProvider, useLocale, useLocaleCode, resolveAgentUILocaleMessages, mergeAgentUILocaleOverrides, AGENT_UI_PRESENTATION_LOCALES } from "./locale.js";
export type { AgentUILocaleCode, AgentUILocaleMessages, AgentUILocaleOverrides } from "./locale.js";

import { AgentUISidebarFrame as InternalSidebarFrame, useSidebarNavigation as internalSidebarNavigation } from "./internal/sidebar-frame.js";
export type AgentUISidebarIcon = "messages-square" | "folder" | "folder-open" | "files" | "search" | "settings" | "database" | "chart-no-axes-combined" | "list" | "bot" | "book-open" | "star" | "circle-help";
export interface AgentUISidebarItem { id: string; icon: AgentUISidebarIcon; label: string; content: ReactNode; railAction?: ReactNode; }
export function AgentUISidebarFrame(props: { items: readonly AgentUISidebarItem[]; defaultActive: string | null; header?: ReactNode; footer?: ReactNode; children: ReactNode }) { return <InternalSidebarFrame {...props} />; }
export function useSidebarNavigation(): () => void { return internalSidebarNavigation(); }

// Product facade reuses the same Sidebar context and upstream-derived primitives.
import { SidebarProvider as InternalSidebarProvider, Sidebar as InternalSidebar, SidebarContent as InternalSidebarContent, SidebarTrigger as InternalSidebarTrigger, useSidebar as internalUseSidebar, SidebarHeader as InternalSidebarHeader, SidebarMenu as InternalSidebarMenu, SidebarMenuItem as InternalSidebarMenuItem, SidebarMenuButton as InternalSidebarMenuButton } from "./internal/adapters-generated/assistant-ui/components/ui/sidebar.js";
export const AgentUISidebarProvider: ComponentType<React.HTMLAttributes<HTMLDivElement> & { defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; isMobile?: boolean }> = InternalSidebarProvider;
export const AgentUISidebar: ComponentType<React.HTMLAttributes<HTMLDivElement> & { side?: "left" | "right"; variant?: "sidebar" | "floating" | "inset"; collapsible?: "offcanvas" | "icon" | "none" }> = InternalSidebar;
export const AgentUISidebarContent: ComponentType<React.HTMLAttributes<HTMLDivElement>> = InternalSidebarContent;
export const AgentUISidebarTrigger: ComponentType<React.ButtonHTMLAttributes<HTMLButtonElement>> = InternalSidebarTrigger;
export function useAgentUISidebar(): { state: "expanded" | "collapsed"; open: boolean; setOpen: (open: boolean) => void; openMobile: boolean; setOpenMobile: (open: boolean) => void; isMobile: boolean; toggleSidebar: () => void } { return internalUseSidebar(); }
export const AgentUISidebarHeader: ComponentType<React.HTMLAttributes<HTMLDivElement>> = InternalSidebarHeader;
export const AgentUISidebarMenu: ComponentType<React.HTMLAttributes<HTMLUListElement>> = InternalSidebarMenu;
export const AgentUISidebarMenuItem: ComponentType<React.HTMLAttributes<HTMLLIElement>> = InternalSidebarMenuItem;
export const AgentUISidebarMenuButton: ComponentType<React.ButtonHTMLAttributes<HTMLButtonElement> & { render?: ReactElement; isActive?: boolean; size?: "default" | "sm" | "lg"; tooltip?: string }> = InternalSidebarMenuButton;
export { ConversationToolTimeline, type ConversationToolTimelineProps } from "./plugins/tool-timeline/adapters/presentation/tool-timeline.js";
export { ConversationThinkingIndicator, type ConversationThinkingIndicatorProps } from "./plugins/thinking-indicator/adapters/presentation/thinking-indicator.js";

export { ConversationCanonicalResponseFooter, type ConversationCanonicalResponseFooterProps } from "./plugins/response-footer/adapters/presentation/response-footer.js";
export { ConversationCanonicalSuggestions, type ConversationCanonicalSuggestionsProps, type ConversationSuggestionItem } from "./plugins/conversation-suggestions/adapters/presentation/conversation-suggestions.js";

export { CanonicalAgentStatusMessage, type AgentStatusMessageProps } from "./plugins/agent-status-message/adapters/presentation/agent-status-message.js";

export { CanonicalAgentPlanMessage, type AgentPlanMessageProps } from "./plugins/agent-plan-message/adapters/presentation/agent-plan-message.js";

export { CanonicalJobProgressMessage, type JobProgressMessageProps } from "./plugins/job-progress-message/adapters/presentation/job-progress-message.js";

export { CanonicalGeneratedFileMessage, type GeneratedFileMessageProps } from "./plugins/generated-file-message/adapters/presentation/generated-file-message.js";

export { CanonicalChartMessage, type ChartMessageProps, type ChartMessageData, type ChartMessageItem } from "./plugins/chart-message/adapters/presentation/chart-message.js";

export { CanonicalContextRetrievalMessage, type ContextRetrievalMessageProps, type ContextRetrievalData, type ContextRetrievalGroup } from "./plugins/context-retrieval-message/adapters/presentation/context-retrieval-message.js";

export { CanonicalSourceCitationsMessage, type SourceCitationsMessageProps } from "./plugins/source-citations-message/adapters/presentation/source-citations-message.js";

export { CanonicalRetrievalChunks, type RetrievalChunksPluginProps } from "./plugins/retrieval-chunks/adapters/presentation/retrieval-chunks.js";

export { CanonicalWebSearch, type WebSearchPluginProps } from "./plugins/web-search/adapters/presentation/web-search.js";

export { CanonicalConversationThreadList, CanonicalConversationThreadListRailAction } from "./plugins/conversation-thread-list/adapters/presentation/conversation-thread-list.js";
export type { ConversationThreadListPluginProps, ConversationThreadListRailActionProps } from "./plugins/conversation-thread-list/adapters/presentation/conversation-thread-list.js";



export { CanonicalConversationQuote } from "./plugins/conversation-quote/adapters/presentation/conversation-quote.js";
export type { ConversationQuotePluginProps, ConversationQuoteData } from "./plugins/conversation-quote/adapters/presentation/conversation-quote.js";

export {
  PolicyThreadList as ConversationPolicyThreadList,
  type ConversationThreadListControlOptions,
  type ConversationThreadListFeatureOptions,
  type ConversationThreadListSearchOption,
} from "./plugins/conversation-thread-list/adapters/presentation/PolicyThreadList.js";

export { CanonicalAgentIdentityPlugin } from "./plugins/agent-identity/adapters/presentation/agent-identity.js";
export type { AgentIdentityPluginProps } from "./plugins/agent-identity/adapters/presentation/agent-identity.js";

export { CanonicalAuthAccountPlugin } from "./plugins/auth-account/adapters/presentation/auth-account.js";
export type { AuthAccountPluginProps } from "./plugins/auth-account/adapters/presentation/auth-account.js";

export { CanonicalYstLoginPlugin, type YstLoginPluginProps } from "./plugins/yst-login/adapters/presentation/yst-login.js";
export { CanonicalAuthGatePlugin } from "./plugins/auth-gate/adapters/presentation/auth-gate.js";
export type { AuthGatePluginProps } from "./plugins/auth-gate/adapters/presentation/auth-gate.js";

export { CanonicalConversationCommandSourcePlugin } from "./plugins/conversation-command-source/adapters/presentation/conversation-command-source.js";
export type { ConversationCommandSourcePluginProps } from "./plugins/conversation-command-source/adapters/presentation/conversation-command-source.js";

export { CanonicalConversationDataSourcePlugin } from "./plugins/conversation-data-source/adapters/presentation/conversation-data-source.js";
export type { ConversationDataSourcePluginProps } from "./plugins/conversation-data-source/adapters/presentation/conversation-data-source.js";

export { CanonicalConversationServicePlugin } from "./plugins/conversation-service/adapters/presentation/conversation-service.js";
export type { ConversationServicePluginProps } from "./plugins/conversation-service/adapters/presentation/conversation-service.js";

export { CanonicalConversationSurfacePlugin } from "./plugins/conversation-surface/adapters/presentation/conversation-surface.js";
export type { ConversationSurfacePluginProps, ConversationSurfaceAdapterProps } from "./plugins/conversation-surface/adapters/presentation/conversation-surface.js";
export type { MessageSpeaker, MessageIdentityOptions } from './plugins/conversation-surface/adapters/presentation/message-identity.js';

export { CanonicalLocaleProviderPlugin } from "./plugins/locale-provider/adapters/presentation/locale-provider.js";
export type { LocaleProviderPluginProps } from "./plugins/locale-provider/adapters/presentation/locale-provider.js";

export { CanonicalConversationMentionTrigger } from "./plugins/mention-trigger/adapters/presentation/mention-trigger.js";
export type { ConversationMentionTriggerPluginProps } from "./plugins/mention-trigger/adapters/presentation/mention-trigger.js";


export { CanonicalConversationSlashCommandTrigger } from "./plugins/slash-command-trigger/adapters/presentation/slash-command-trigger.js";
export type { ConversationSlashCommandTriggerProps } from "./plugins/slash-command-trigger/adapters/presentation/slash-command-trigger.js";

export { CanonicalTaskGroupPlugin } from "./plugins/task-group/adapters/presentation/task-group.js";
export type { TaskGroupPluginProps } from "./plugins/task-group/adapters/presentation/task-group.js";

export { CanonicalThemeProviderPlugin } from "./plugins/theme-provider/adapters/presentation/theme-provider.js";
export type { ThemeProviderPluginProps } from "./plugins/theme-provider/adapters/presentation/theme-provider.js";

export { CanonicalThemeSwitchPlugin } from "./plugins/theme-switch/adapters/presentation/theme-switch.js";
export type { ThemeSwitchPluginProps } from "./plugins/theme-switch/adapters/presentation/theme-switch.js";

export { createAgentUIThemeService, readAgentUITheme } from "./plugins/theme-provider/adapters/presentation/theme-service.js";

export { createAgentUILocaleService } from "./plugins/locale-provider/adapters/presentation/locale-service.js";

export { createAuthSession } from "./plugins/auth-gate/adapters/presentation/session.js";

export { CanonicalLocaleSwitchPlugin } from "./plugins/locale-switch/adapters/presentation/locale-switch.js";
export type { LocaleSwitchPluginProps } from "./plugins/locale-switch/adapters/presentation/locale-switch.js";

// Project Plugin SDK. Providers and consumers share these exact module instances.
export * from "./contracts.js";
export * from "./plugin-api/PluginInstanceContext.js";
export * from "./plugin-api/PluginRenderScope.js";
export * from "./plugin-api/PluginServiceContext.js";
export * from "./plugin-api/usePluginService.js";
export * from "./plugin-api/ApplicationLifecycleContext.js";

export { CanonicalAskUserQuestion, type AskUserQuestionProps } from "./plugins/ask-user-question/adapters/presentation/ask-user-question.js";
export { askUserQuestionParameters, parseHumanQuestionRequest, parseHumanQuestionResult, type HumanQuestionOption, type HumanQuestionStep, type HumanQuestionRequest, type HumanQuestionResult } from "./plugins/ask-user-question/adapters/presentation/contract.js";

export { ToolCallCardRoot, ToolCallCardContent, ConversationToolResult, type ConversationToolResultProps, type ToolCardPresentationProps, type ToolApprovalClassNames, type ToolApprovalStyles, type ToolResultContentProps, type ToolResultPart, type ToolResultSource } from "./plugins/tool-result/adapters/presentation/tool-result.js";
export type {
  ToolCallRenderContext, ToolCallComponentProps, ToolResultComponents,
  ToolHeaderProps, ToolArgsProps, ToolApprovalProps, ApprovalCardProps,
  ToolResultProps, ToolErrorProps, ToolTextProps, ToolImageProps, ToolAudioProps, ToolVideoProps, ToolFileProps,
  ToolErrorRenderContext, ToolApprovalRenderContext,
  ToolApprovalRenderAction, ToolCallData, ToolCallMethods, ToolDefaultViews, ToolResultContext, ToolTextResultView, ToolMediaResultView,
} from "./plugins/tool-result/adapters/presentation/tool-result.js";
import { useConversationToolRenderer } from "./internal/tool-renderer-context.js";
import { ConversationToolResult as DefaultToolResult } from "./plugins/tool-result/adapters/presentation/tool-result.js";
/** Default frontend-tool UI follows the thread's semantic renderer selection. */
export function ConversationDefaultTool(props: ConversationToolCallProps & { resultOnly?: boolean }) {
  const Renderer = useConversationToolRenderer() ?? DefaultToolResult;
  return <Renderer {...props} />;
}

export { ConversationSurface, ConversationWelcome, ConversationEmptyState, type ConversationSurfaceProps, type ConversationTheme } from "./internal/conversation-surface.js";

export { createDefaultAgentUIPresentation } from "./presentation.js";

export { ConversationSkills } from "./plugins/skills/adapters/presentation/skills.js";
export type { ConversationSkillsProps, ConversationSkillItem, ConversationSkill, ConversationWorkflow } from "./plugins/skills/adapters/presentation/skills.js";
export { ConversationSkillsBar } from "./plugins/skills/adapters/presentation/bar.js";
export type { ConversationSkillsPluginProps } from "./plugins/skills/adapters/presentation/bar.js";
export { readConversationSkillData } from './plugins/skills/adapters/presentation/skill-data.js';
export type { ConversationSkillData } from './plugins/skills/adapters/presentation/skill-data.js';
export { CONVERSATION_SKILLS_SERVICE, createConversationSkillsService } from './plugins/skills/adapters/presentation/service.js';
export type { ConversationSkillsService, ConversationSkillComposerBinding, ConversationSkillsLifecycle } from './plugins/skills/adapters/presentation/service.js';
export { useSkillSelection, type ConversationSkillsSnapshot, type ConversationSkillsController } from './plugins/skills/adapters/presentation/use-skills.js';
export { ConversationSkillSelection } from "./plugins/skills-selection/adapters/presentation/selection.js";
export type { ConversationSkillSelectionProps } from "./plugins/skills-selection/adapters/presentation/selection.js";
export { ConversationSkillsSelection } from "./plugins/skills-selection/adapters/presentation/binding.js";
export type { ConversationSkillsSelectionPluginProps } from "./plugins/skills-selection/adapters/presentation/binding.js";
export { ConversationMessageSkill } from "./internal/composer-skill.js";

export { WorkbenchPanel } from './plugins/workbench-panel/adapters/presentation/workbench-panel.js';
export type { WorkbenchPanelProps, WorkbenchPanelItem } from './plugins/workbench-panel/adapters/presentation/workbench-panel.js';
export { WORKBENCH_PANEL_SERVICE, DEFAULT_WORKBENCH_PANEL_IDS, createWorkbenchPanelService } from './plugins/workbench-panel/adapters/presentation/service.js';
export type { WorkbenchPanelService, WorkbenchPanelSnapshot } from './plugins/workbench-panel/adapters/presentation/service.js';
export { WorkbenchPanelActions } from './plugins/workbench-panel-actions/adapters/presentation/workbench-panel-actions.js';
export type { WorkbenchPanelActionsProps } from './plugins/workbench-panel-actions/adapters/presentation/workbench-panel-actions.js';
export { NavigationMenu } from './plugins/navigation-menu/adapters/presentation/navigation-menu.js';
export type { NavigationMenuProps, NavigationMenuItem } from './plugins/navigation-menu/adapters/presentation/navigation-menu.js';

export { useComposer, readComposerMessageData, type ComposerController, type ComposerState, type ComposerAttachment, type ComposerMessageDataAdapter, type ComposerData, type ComposerDataSource, type ComposerDataOptions, type ComposerRequestAdapter, type ComposerRequestAdapterInput } from "./composer-support.js";
export { createComposerInputController } from "./composer-support.js";
export type { AgentComposerAttachmentInput, AgentComposerSetTextOptions } from "./composer-support.js";


import { ThreadFollowupSuggestions as InternalFollowupSuggestions } from "./internal/adapters-generated/assistant-ui/components/assistant-ui/elements/follow-up-suggestions.aui.js";
export function ConversationFollowupSuggestions(): ReactElement {
  return <InternalFollowupSuggestions />;
}

export { STACK_NAVIGATION_SERVICE } from '@za38.03/agent-ui-runtime/contracts';
export type { StackNavigationService, StackNavigationSnapshot, StackViewState } from '@za38.03/agent-ui-runtime/contracts';
