export type {
  AttachmentConfig, AttachmentDataSource, DictationConfig, DictationDataSource,
  DictationDataSourceOptions, FeedbackConfig, FeedbackDataSource,
  ServiceDataSourceOptions, ServiceRequestConfig,
} from "./service-config.js";
import type { AttachmentConfig, DictationConfig, FeedbackConfig, ServiceRequestConfig } from "./service-config.js";
import type { ConversationFeedbackAdapter } from "./feedback.js";
export { AgentUIRuntimeBinding, AgentUIConnectionState, AgentUIOutlet, AgentUIHostUserProvider, useHostUser, useAgent, useOptionalAgent, useAgentEvent, useAgentAppEvent, useSurfaceTarget, AgentUIHostError } from "./host/AgentUIProvider.js";
export type { AgentUIUser, AgentUIHost, AgentUIHostSnapshot, AgentUIEventMap, AgentUIConnectionStatus, AgentUIAppEventListener } from "./host/AgentUIProvider.js";
export * from "./host/AgentUIAgentsProvider.js";
export type { AgentUIThread, AgentUISendOptions } from "./host/threads.js";
export type { AgentStateSetter, AgentStateUpdate, AgentStateUpdater } from "@za38.03/agent-ui-core";
export type { AgentComposerController, AgentComposerSnapshot, AgentComposerAttachmentInput, AgentComposerSetTextOptions, AgentComposerQuote, AgentComposerRunConfig } from "./composer.js";
export type { AgentUIContext, AgentUIContextValue, AgentSendOptions } from "@za38.03/agent-ui-core";
export { InvalidAgentUIContextError } from "@za38.03/agent-ui-core";
export { createAgentUIFrontendTools, combineAgentFrontendToolSources } from "./host/frontend-tools.js";
export type { AgentUIFrontendTool, AgentUIFrontendToolContext } from "./host/frontend-tools.js";
export type { AgentFrontendToolSource } from "@za38.03/agent-ui-core";
export { AgentUIConversationBinding } from "./host/AgentUIConversationBinding.js";
import type {
  AgentApplicationEvent,
  AgentApplicationEventListener,
  AgentFrontendToolSource,
  AgentInterruptResponse,
  AgentRuntime,
  AgentRuntimeSnapshot,
  AgentUserInput,
  AgentUIContext,
} from "@za38.03/agent-ui-core";
import type { AbstractAgent, HttpAgentConfig } from "@ag-ui/client";
import type { AttachmentAdapter, DictationAdapter } from "@assistant-ui/core";
import {
  ConversationRuntimeProvider as InternalConversationRuntimeProvider,
  type ConversationAgentFactory as InternalConversationAgentFactory,
} from "./ConversationRuntimeProvider.js";
import {
  useConversationRuntimeBridge as useInternalConversationRuntimeBridge,
  useConversationRuntimeObservation as useInternalConversationRuntimeObservation,
} from "./ConversationRuntimeBridgeContext.js";
import type { ConversationObservationSnapshot } from "./observation/types.js";
import type {
  ConversationLoadedThread,
  ConversationAssistantRunUpdate,
  ConversationMessage,
  ConversationRunResume,
  ConversationThreadBinding,
  ConversationThreadListItem,
  ConversationThreadListSnapshot,
} from "./threads/types.js";
import type { ConversationToolkit, ConversationTransientMessageService } from "./plugin-api/index.js";
import type { ReactNode } from "react";
import type { ConversationRunContextGetter, ConversationStarterSuggestion, ConversationTitleGenerator } from "./conversation-types.js";
export type { AgentUIBeforeRequest, AgentUIRequestInput, AgentUIRequestPatch } from "./before-request.js";
import type { AgentUIBeforeRequest } from "./before-request.js";

export { projectLangChainHistory } from "./history/langchain-history-projector.js";

export interface ConversationAgentFactoryConfig {
  endpoint: string;
  threadId: string;
  getRequestConfig?: (() => ServiceRequestConfig | undefined) | undefined;
  getRequestEndpoint?: (() => string) | undefined;
  getFetch?: (() => HttpAgentConfig["fetch"]) | undefined;
}

export type ConversationAgentFactory = (
  config: ConversationAgentFactoryConfig,
) => AbstractAgent;

export interface ConversationRuntimeProviderProps<TState = unknown> {
  inputControllerFactory?: import("./plugin-api/input-controller.js").ConversationInputControllerFactory | undefined;
  /** Page-memory presentation service; never enters Agent messages or persistence. */
  transientMessages?: ConversationTransientMessageService | undefined;
  /** Optional when custom fetch owns the destination; no default service URL. */
  endpoint?: string | undefined;
  request?: ServiceRequestConfig | undefined;
  /** Default business parameters; per-send ctx shallowly overrides matching keys. */
  ctx?: AgentUIContext | undefined;
  /** Custom AG-UI transport; receives an empty URL when endpoint is omitted, plus merged request configuration. */
  fetch?: HttpAgentConfig["fetch"];
  /** Optional asynchronous preparation of each AG-UI request. */
  beforeRequest?: AgentUIBeforeRequest | undefined;
  /** Initial local title only; omitted or blank results use the first user message's text. Existing titles are preserved. */
  conversationTitle?: ConversationTitleGenerator | undefined;
  threadBinding: ConversationThreadBinding<TState>;
  frontendTools?: AgentFrontendToolSource | undefined;
  toolkit?: ConversationToolkit | undefined;
  suggestions?: readonly ConversationStarterSuggestion[] | undefined;
  /** Read current Host context for each request. Errors report through onError; the run continues without these entries. */
  getRunContext?: ConversationRunContextGetter | undefined;
  /** Built-in Base64 file handling, optionally backed by an upload URL. */
  attachments?: AttachmentConfig | false | undefined;
  /** Browser speech recognition or a configured transcription URL. */
  dictation?: DictationConfig | false | undefined;
  /** Local UI selection, optionally submitted to a feedback URL. */
  feedback?: FeedbackConfig | false | undefined;
  /** Advanced adapter override, preferred over attachments configuration. */
  attachmentAdapter?: AttachmentAdapter | undefined;
  /** Official assistant-ui adapter; the application owns speech-to-text. */
  dictationAdapter?: DictationAdapter | undefined;
  feedbackAdapter?: ConversationFeedbackAdapter | undefined;
  children: ReactNode;
  onError?: ((error: Error) => void) | undefined;
  unstable_agentFactory?: ConversationAgentFactory | undefined;
}

export function ConversationRuntimeProvider<TState = unknown>(
  props: Readonly<ConversationRuntimeProviderProps<TState>>,
) {
  return (
    <InternalConversationRuntimeProvider
      {...props}
      unstable_agentFactory={
        props.unstable_agentFactory as InternalConversationAgentFactory | undefined
      }
    />
  );
}

export interface ConversationRuntimeBridge<TState = unknown> {
  agentRuntime: ConversationAgentRuntimeBridge<TState>;
  applicationEvents: ConversationApplicationEventSource;
  observation: ConversationObservationSource;
  threadBinding: ConversationThreadBinding<TState>;
  frontendTools?: ConversationFrontendToolPort | undefined;
}

export function useConversationRuntimeBridge<TState = unknown>(): ConversationRuntimeBridge<TState> {
  return useInternalConversationRuntimeBridge<TState>() as unknown as ConversationRuntimeBridge<TState>;
}

export function useConversationRuntimeObservation(): ConversationObservationSnapshot {
  return useInternalConversationRuntimeObservation();
}

export interface ConversationAgentRuntimeBridge<TState = unknown>
  extends AgentRuntime<TState> {
  readonly composer: import("./composer.js").AgentComposerController;
  readonly observation: ConversationObservationSource;
  recordCancellation(): void;
  recordError(value: unknown): void;
}

export interface ConversationApplicationEventSource {
  start(): void;
  stop(): void;
  subscribe(listener: AgentApplicationEventListener): () => void;
}

export interface ConversationObservationSource {
  getSnapshot(): ConversationObservationSnapshot;
  subscribe(listener: () => void): () => void;
}

export { createConversationFrontendToolPort } from "./tools/types.js";
export type { ConversationFrontendToolPort } from "./tools/types.js";
import type { ConversationFrontendToolPort } from "./tools/types.js";

export function createEphemeralConversationThreadBinding(initialThreadId?: string): ConversationThreadBinding {
  let threadId = initialThreadId ?? crypto.randomUUID();
  const drafts = new Set(initialThreadId === undefined ? [threadId] : []);
  const listeners = new Set<() => void>();

  return {
    getThreadId: () => threadId,
    getThreadIsNew: id => drafts.has(id),
    reserveThread: id => { drafts.add(id); },
    activateThread(id) {if(threadId===id)return;threadId=id;for(const listener of listeners)listener();},
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async createNewThread() {
      threadId = crypto.randomUUID();
      drafts.add(threadId);
      for (const listener of listeners) listener();
      return threadId;
    },
  };
}

export type {
  ConversationTitleGenerator,
  ConversationRunContextGetter,
  ConversationStarterSuggestion,
} from "./conversation-types.js";

export type {
  ConversationLoadedThread,
  ConversationAssistantRunUpdate,
  ConversationMessage,
  ConversationRunResume,
  ConversationThreadBinding,
  ConversationThreadListItem,
  ConversationThreadListSnapshot,
} from "./threads/types.js";

export type {
  ConversationObservationSnapshot,
  ConversationToolCallObservation,
} from "./observation/types.js";

export { AgentUiRuntimeBusyError, InvalidAgentInputError, UnsupportedAgentInputError } from "./errors.js";

export type {
  AgentInterruptResponse,
  AgentRuntimeSnapshot,
  AgentUserInput,
};

export type { ConversationFeedbackAdapter, ConversationFeedbackSubmission } from "./feedback.js";

export * from "./agent-context/AgentRuntimeContext.js";
export * from "./agent-context/AgentRuntimeProvider.js";
export * from "./agent-context/agent-runtime-hooks.js";
