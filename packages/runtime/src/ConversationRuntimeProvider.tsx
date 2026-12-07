import { createAttachmentAdapter, createDictationAdapter, createFeedbackAdapter } from "./service-adapters.js";
import { useLocale } from "./locale.js";
import type { AttachmentConfig, DictationConfig, FeedbackConfig, ServiceRequestConfig } from "./service-config.js";
import type { ConversationFeedbackAdapter } from "./feedback.js";
import { installConversationCommandForwarding } from "./compatibility/conversation-command-forwarding-agent.js";
import type { AbstractAgent, HttpAgentConfig } from "@ag-ui/client";
import { ConversationComposerGuardProvider, ConversationCommandDecisionProvider, ConversationTransientMessageProvider, createConversationTransientMessageService, type ConversationCommandDecisionBinding, type ConversationTransientMessageService, type ConversationToolkit } from "./plugin-api/index.js";
import { normalizeSseResponse } from "./compatibility/sse-line-endings.js";
import type { AgentFrontendToolSource } from "@za38.03/agent-ui-core";
import { useFrontendToolSource, useFrontendToolkit } from "./tools/use-frontend-tool-source.js";
import { installCancelledToolContinuationGuard } from "./compatibility/cancelled-tool-continuation.js";
import { installConversationOutgoingMessages } from "./compatibility/conversation-outgoing-messages.js";
import type { ConversationInputController, ConversationInputControllerFactory } from './plugin-api/input-controller.js';
import { usePresentation } from './presentation.js';
import {
  AuiConfig,
  AssistantRuntimeProvider,
  Suggestions,
  Tools,
  useAui,
  useAuiEvent,
  useAuiState,
  useRemoteThreadListRuntime,
  type AssistantRuntime,
  type AttachmentAdapter,
  type DictationAdapter,
  type FeedbackAdapter,
  type ThreadHistoryAdapter,
  type ThreadMessage,
} from "@assistant-ui/react";
import {
  useAgUiRuntime,
} from "@assistant-ui/react-ag-ui";
import {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  ConversationRuntimeBridgeProvider,
  type ConversationRuntimeBridge,
} from "./ConversationRuntimeBridgeContext.js";
import {
  createConversationAgentRuntimeBridge,
  type ConversationAgentRuntimeBridge,
} from "./compatibility/conversation-runtime-bridge.js";
import { ConversationHttpAgent } from "./compatibility/conversation-http-agent.js";
import { ConversationApplicationEventSource } from "./events/conversation-application-event-source.js";
import type {
  ConversationThreadBinding,
  ConversationLoadedThread,
} from "./threads/types.js";
import { createConversationRemoteThreadListAdapter } from "./threads/conversation-remote-thread-list-adapter.js";
import { createConversationFrontendToolPort } from "./tools/types.js";
import { createAssistantUiFrontendToolkit } from "./tools/assistant-ui-frontend-tool-adapter.js";
import type { ConversationRunContextGetter, ConversationStarterSuggestion, ConversationTitleGenerator } from "./conversation-types.js";
import type { AgentUIContext } from "@za38.03/agent-ui-core";
import { useThreadRegistrar } from "./host/AgentUIProvider.js";
import { ConversationRequestRouting } from "./compatibility/conversation-request-routing.js";
import { HostThreadNavigation } from "./host/ConversationThreadNavigation.js";
import type { AgentUIBeforeRequest } from "./before-request.js";
import { installConversationBeforeRequest } from "./compatibility/conversation-before-request.js";
import { ConversationMessageMetadataStore } from './compatibility/conversation-message-metadata.js';
import { ConversationToolResultStore } from './compatibility/conversation-tool-results.js';
import { ConversationA2uiActions } from './compatibility/conversation-a2ui-actions.js';
import { withStreamedToolResults } from './tools/streamed-tool-renderer.js';
import { ComposedPresentContext, readPresentRenderers } from './tools/composed-present-renderer.js';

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
  inputControllerFactory?: ConversationInputControllerFactory | undefined;
  transientMessages?: ConversationTransientMessageService | undefined;
  /** Optional when custom fetch owns the destination; no default service URL. */
  endpoint?: string | undefined;
  request?: ServiceRequestConfig | undefined;
  /** Default business parameters merged into forwardedProps.ctx on every request. */
  ctx?: AgentUIContext | undefined;
  /** Custom AG-UI transport; receives an empty URL when endpoint is omitted, plus merged request configuration. */
  fetch?: HttpAgentConfig["fetch"];
  beforeRequest?: AgentUIBeforeRequest | undefined;
  /** Initial local title only; omitted or blank results use the first user message's text. Existing titles are preserved. */
  conversationTitle?: ConversationTitleGenerator | undefined;
  /** Internal Host preview override also applies to workflow requests. */
  requestEndpointOverride?: string | undefined;
  threadBinding: ConversationThreadBinding<TState>;
  /** Canonical business IDs only. The application owns browser navigation. */
  threadNavigation?: {
    threadId: string | undefined;
    onChange(id: string | undefined, replace: boolean): void;
  } | undefined;
  frontendTools?: AgentFrontendToolSource | undefined;
  toolkit?: ConversationToolkit | undefined;
  suggestions?: readonly ConversationStarterSuggestion[] | undefined;
  getRunContext?: ConversationRunContextGetter | undefined;
  /** Built-in file handling, with optional upload service configuration. */
  attachments?: AttachmentConfig | false | undefined;
  /** Streaming ASR; unavailable without a configured WebSocket endpoint. */
  dictation?: DictationConfig | false | undefined;
  /** In-session selection or a configured persistence service. */
  feedback?: FeedbackConfig | false | undefined;
  /** Advanced override of concrete file configuration. */
  attachmentAdapter?: AttachmentAdapter | undefined;
  feedbackAdapter?: ConversationFeedbackAdapter | undefined;
  children: ReactNode;
  onError?: ((error: Error) => void) | undefined;
  /** Test seam; production callers should use the default per-thread HttpAgent. */
  unstable_agentFactory?: ConversationAgentFactory | undefined;
}

const defaultAgentFactory: ConversationAgentFactory = ({ endpoint, threadId, getRequestConfig, getRequestEndpoint, getFetch }) =>
  new ConversationHttpAgent({
    url: endpoint,
    threadId,
    headers: { Accept: "text/event-stream" },
    fetch: async (url, init) => {
      const config = getRequestConfig?.();
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(config?.headers ?? {})) headers.set(name, value);
      const customFetch = getFetch?.();
      const target = getRequestEndpoint?.() ?? url;
      if (!customFetch && !target.trim()) throw new Error("AGENT_UI_ENDPOINT_REQUIRED");
      const send = customFetch ?? ((url: string, init: RequestInit) => globalThis.fetch(url, init));
      return normalizeSseResponse(await send(target, { ...init, headers, ...(config?.credentials === undefined ? {} : { credentials: config.credentials }) }));
    },
  });

type ThreadOptions = Pick<ConversationRuntimeProviderProps, "onError" | "getRunContext"> & {
  frontendTools: AgentFrontendToolSource | undefined;
  resolvedAttachments: AttachmentAdapter | undefined;
  resolvedDictation: DictationAdapter | undefined;
  resolvedFeedback: ConversationFeedbackAdapter | undefined;
};
function createThreadOptionsStore(initial: ThreadOptions) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update(next: ThreadOptions) { if (current === next) return; current = next; listeners.forEach(listener => listener()); },
  };
}

export function ConversationRuntimeProvider<TState = unknown>({
  transientMessages,
  inputControllerFactory,
  // HttpAgent requires a string; an empty value leaves the destination to custom fetch.
  endpoint = "",
  request,
  ctx,
  fetch: requestFetch,
  beforeRequest,
  conversationTitle,
  requestEndpointOverride,
  threadBinding,
  threadNavigation,
  frontendTools: providedFrontendTools,
  toolkit: providedToolkit,
  suggestions,
  getRunContext,
  attachments,
  dictation,
  feedback: feedbackConfig,
  attachmentAdapter,
  feedbackAdapter,
  children,
  onError,
  unstable_agentFactory = defaultAgentFactory,
}: Readonly<ConversationRuntimeProviderProps<TState>>) {
  const serviceMessages = useLocale("serviceAdapters");
  const registerHostThread = useThreadRegistrar();
  const requestRef = useRef(request);
  useLayoutEffect(() => { requestRef.current = request; }, [request]);
  const ctxRef = useRef(ctx);
  useLayoutEffect(() => { ctxRef.current = ctx; }, [ctx]);
  const fetchRef = useRef(requestFetch);
  useLayoutEffect(() => { fetchRef.current = requestFetch; }, [requestFetch]);
  const beforeRequestRef = useRef(beforeRequest);
  useLayoutEffect(() => { beforeRequestRef.current = beforeRequest; }, [beforeRequest]);
  const conversationTitleRef = useRef(conversationTitle);
  useLayoutEffect(() => { conversationTitleRef.current = conversationTitle; }, [conversationTitle]);
  const frontendTools = useFrontendToolSource(providedFrontendTools);
  const toolkit = useFrontendToolkit(providedToolkit);
  // Compare HTTP options by value, but keep custom implementations out of serialization.
  const attachmentKey = JSON.stringify(attachments && { ...attachments, dataSource: undefined });
  const dictationKey = JSON.stringify(dictation);
  const feedbackKey = JSON.stringify(feedbackConfig && { ...feedbackConfig, dataSource: undefined });
  const attachmentDataSource = attachments ? attachments.dataSource : undefined;
  const feedbackDataSource = feedbackConfig ? feedbackConfig.dataSource : undefined;
  const attachmentTransfers = useRef(new Map<string, AbortController>());
  useEffect(() => () => { for (const controller of attachmentTransfers.current.values()) controller.abort(); attachmentTransfers.current.clear(); }, []);
  const resolvedAttachments = useMemo(() => attachmentAdapter ?? (attachments === false ? undefined : createAttachmentAdapter(attachments ?? {}, serviceMessages, attachmentTransfers.current)), [attachmentAdapter, attachmentKey, attachmentDataSource, serviceMessages]);
  const resolvedDictation = useMemo(() => createDictationAdapter(dictation || undefined, serviceMessages, onError), [dictationKey, serviceMessages, onError]);
  const resolvedFeedback = useMemo(() => feedbackAdapter ?? (feedbackConfig === false ? undefined : createFeedbackAdapter(feedbackConfig ?? {}, serviceMessages)), [feedbackAdapter, feedbackKey, feedbackDataSource, serviceMessages]);
  const presentation = usePresentation();
  const selectedInputFactory = inputControllerFactory ?? presentation.createInputController;
  const inputController = useMemo(() => selectedInputFactory?.(), [selectedInputFactory]);
  const [defaultTransientMessages] = useState(createConversationTransientMessageService);
  const transientMessageService = transientMessages ?? defaultTransientMessages;
  const toolRevision = useSyncExternalStore(
    useCallback(listener => frontendTools?.subscribe(listener) ?? (() => {}), [frontendTools]),
    () => frontendTools?.getRevision() ?? 0,
    () => frontendTools?.getRevision() ?? 0,
  );
  const resolvedToolkit = useMemo(
    () => withStreamedToolResults(createAssistantUiFrontendToolkit(frontendTools, toolkit)),
    [frontendTools, toolkit, toolRevision],
  );
  // Updating presentation/adapters must update mounted threads, not replace the
  // upstream runtimeHook: a new hook identity retires every thread instance.
  const threadOptions = useMemo<ThreadOptions>(() => ({
    frontendTools, onError, getRunContext, resolvedAttachments, resolvedDictation,
    resolvedFeedback,
  }), [frontendTools, onError, getRunContext, resolvedAttachments, resolvedDictation, resolvedFeedback]);
  const [optionsStore] = useState(() => createThreadOptionsStore(threadOptions));
  useLayoutEffect(() => optionsStore.update(threadOptions), [optionsStore, threadOptions]);
  const config = useMemo(() => {
    const tools = Tools({ toolkit: resolvedToolkit });
    const staticSuggestions = suggestions === undefined
      ? undefined
      : Suggestions(
        suggestions.map((suggestion) => ({
          title: suggestion.title ?? suggestion.prompt,
          label: suggestion.label ?? "",
          prompt: suggestion.prompt,
        })),
      );
    if (tools === undefined && staticSuggestions === undefined) {
      return undefined;
    }
    return AuiConfig({
      ...(tools === undefined ? {} : { tools }),
      ...(staticSuggestions === undefined
        ? {}
        : { suggestions: staticSuggestions }),
    });
  }, [suggestions, resolvedToolkit]);
  const persistence = useMemo(() => createConversationRemoteThreadListAdapter(
    threadBinding, () => beforeRequestRef.current !== undefined,
    text => conversationTitleRef.current?.(text),
  ), [threadBinding]);
  const sessions = useMemo(() => new ConversationThreadSessions<TState>(), [threadBinding]);
  const outerRuntime = useRef<AssistantRuntime | null>(null);
  const navigationRef = useRef(threadNavigation);
  useLayoutEffect(() => { navigationRef.current = threadNavigation; }, [threadNavigation]);
  const runtimeHook = useCallback(function useConversationThreadRuntime() {
    const { frontendTools, onError, getRunContext, resolvedAttachments, resolvedDictation,
      resolvedFeedback } = useSyncExternalStore(optionsStore.subscribe, optionsStore.getSnapshot, optionsStore.getSnapshot);
    const aui = useAui();
    const item = aui.threadListItem().getState();
    // Keep the upstream runtime mounted while the first request binds a backend ID.
    const [owner] = useState(() => {
      const inputSessionId = persistence.identity(item.id, item.remoteId);
      return { localId: item.id, inputSessionId, getId: () => persistence.identity(item.id, item.remoteId) };
    });
    const ownedId = useSyncExternalStore(persistence.subscribe, owner.getId, owner.getId);
    // Observe upstream-owned user messages synchronously before transport starts.
    const submittedMessagesRef = useRef(new Map<string, ThreadMessage>());
    const commandForwarderRef = useRef<ReturnType<typeof installConversationCommandForwarding> | undefined>(undefined);
    const agent = useMemo(() => {
      const routing = new ConversationRequestRouting(endpoint, () => ctxRef.current);
      const created = unstable_agentFactory({ endpoint, threadId: owner.getId(), getRequestConfig: () => requestRef.current, getRequestEndpoint: () => requestEndpointOverride ?? routing.getEndpoint(), getFetch: () => fetchRef.current });
      commandForwarderRef.current = installConversationCommandForwarding(created);
      created.use(routing);
      return created;
    }, [endpoint, requestEndpointOverride, owner, unstable_agentFactory]);
    const bridgeRef = useRef<ConversationAgentRuntimeBridge<TState> | null>(null);
    const rejoinRef = useRef<ConversationHttpAgent | undefined>(undefined);
    const nativeRuntimeRef = useRef<AssistantRuntime | undefined>(undefined);
    const ownedBinding = useMemo<ConversationThreadBinding<TState>>(() => ({
      getThreadId: owner.getId,
      subscribe: listener => {
        const stopBinding = threadBinding.subscribe(listener);
        const stopIdentity = persistence.subscribe(listener);
        return () => { stopBinding(); stopIdentity(); };
      },
      createNewThread: () => threadBinding.createNewThread(),
    }), [owner, threadBinding, persistence]);
    const toolContinuation = useMemo(() => {
      const guard = installCancelledToolContinuationGuard(agent);
      installConversationOutgoingMessages(agent, inputController, owner.inputSessionId, () => nativeRuntimeRef.current, () => [...submittedMessagesRef.current.values()]);
      installConversationBeforeRequest(agent, {
        getBeforeRequest: () => beforeRequestRef.current,
        getThreadId: () => persistence.requestThreadId(owner.localId),
        bindThreadId: id => persistence.bindThreadId(owner.localId, id),
        onRunId: id => bridgeRef.current?.recordRunId(id),
      });
      return guard;
    }, [agent]);
    useLayoutEffect(() => {
      if (!threadBinding.onThreadRunStarted) return;
      const subscription = agent.subscribe({
        onRunStartedEvent: ({ input, event }) => {
          if (rejoinRef.current === agent) bridgeRef.current?.recordRunId(event.runId);
          // Use the request identity even if the user switched threads during startup.
          const wasNew = threadBinding.getThreadIsNew?.(input.threadId);
          threadBinding.onThreadRunStarted?.(input.threadId);
          // A reserved ID (including one assigned by beforeRequest) is not
          // reopenable until the server accepts the first request.
          if (wasNew && !threadBinding.getThreadIsNew?.(input.threadId) &&
              outerRuntime.current?.threads.getState().mainThreadId === item.id) {
            navigationRef.current?.onChange(input.threadId, true);
          }
        },
      });
      return () => subscription.unsubscribe();
    }, [agent, threadBinding, item.id]);
    // Composer cancellation can stop a frontend tool after the wire run has
    // already finished, so AG-UI's onCancel will not fire. Mark this turn before
    // upstream publishes the tool cancellation receipt and attempts continuation.
    useAuiEvent("composer.cancel", () => toolContinuation.cancel());
    useLayoutEffect(() => () => toolContinuation.cancel(), [toolContinuation, frontendTools]);
    const history = useMemo<ThreadHistoryAdapter>(() => ({
      async load() {
        submittedMessagesRef.current.clear();
        const loaded: ConversationLoadedThread<TState> = item.remoteId === undefined ? { messages: [] } :
          await (threadBinding.loadThread?.(owner.getId()) ?? threadBinding.selectThread?.(owner.getId()) ?? Promise.resolve({ messages: [] }));
        const messages = loaded.messages.map(message => message as unknown as ThreadMessage);
        inputController?.onHistoryLoaded?.(owner.inputSessionId, messages);
        for (const message of messages) {
          if (message.role === "user") submittedMessagesRef.current.set(message.id, message);
        }
        const { connect } = loaded;
        rejoinRef.current = undefined;
        if (connect) {
          if (!(agent instanceof ConversationHttpAgent)) throw new Error("AGENT_UI_RESUME_AGENT_REQUIRED");
          agent.prepareConnection(connect);
          rejoinRef.current = agent;
        }
        return {
          messages: messages.map((message, index) => ({
            parentId: index === 0 ? null : messages[index - 1]!.id,
            message,
          })),
          ...(loaded.state === undefined ? {} : { state: loaded.state as never }),
          ...(connect ? { unstable_resume: true } : {}),
        };
      },
      async append({ message }) {
        if (message.role === "user") submittedMessagesRef.current.set(message.id, message);
        await aui.threadListItem().initialize();
      },
    }), [agent, aui, owner, threadBinding]);
    const isDisabled = useSyncExternalStore(
      ownedBinding.subscribe,
      () => threadBinding.getThreadIsDisabled?.(ownedId) ?? false,
      () => threadBinding.getThreadIsDisabled?.(ownedId) ?? false,
    );
    const feedback = useMemo<FeedbackAdapter | undefined>(() => resolvedFeedback === undefined ? undefined : ({
      submit({ message, type, comment }) {
        // Upstream owns optimistic selection. Catch both sync and async Host failures.
        const report = (cause: unknown) => {
          const error = cause instanceof Error ? cause : new Error(String(cause));
          // Feedback persistence is an application error, never an inference failure.
          if (outerRuntime.current?.threads.getState().mainThreadId === item.id && onError !== undefined) {
            onError(error);
          } else {
            console.error("[agent-ui] feedback persistence failed", error);
          }
        };
        try {
          void Promise.resolve(resolvedFeedback.submit({
            threadId: owner.getId(), messageId: message.id, type,
            ...(comment === undefined ? {} : { comment }),
          })).catch(report);
        } catch (error) { report(error); }
      },
    }), [resolvedFeedback, owner, item.id, onError]);
    // Upstream reports getter errors through onError but still sends the run.
    // Keep that non-fatal error out of the bridge's inference-failure state.
    const contextError = useRef<Error | undefined>(undefined);
    const readRunContext = useMemo<ConversationRunContextGetter | undefined>(() => getRunContext === undefined ? undefined : input => {
      try { return getRunContext(input); }
      catch (cause) {
        const error = cause instanceof Error ? cause : new Error(String(cause));
        contextError.current = error;
        throw error;
      }
    }, [getRunContext]);
    const runtime = useAgUiRuntime({
      agent, isDisabled, showThinking: true, unstable_enableMessageQueue: false,
      resumeTranscript: "appended",
      ...(readRunContext === undefined ? {} : { getRunContext: readRunContext }),
      adapters: {
        history,
        ...(feedback === undefined ? {} : { feedback }),
        ...(resolvedAttachments === undefined ? {} : { attachments: resolvedAttachments }),
        ...(resolvedDictation === undefined ? {} : { dictation: resolvedDictation }),
      },
      onCancel: () => bridgeRef.current?.recordCancellation(),
      onError: error => {
        const isContextError = contextError.current === error;
        contextError.current = undefined;
        if (!isContextError) bridgeRef.current?.recordError(error);
        // A foreground callback must not project a background error into the current UI.
        // A fast rejoin failure may precede the initial main-thread commit.
        const active = outerRuntime.current?.threads.getState().mainThreadId === item.id;
        if (active || (rejoinRef.current === agent && requestedIdRef.current === item.remoteId)) {
          onError?.(error);
        }
      },
    });
    nativeRuntimeRef.current = runtime;
    const a2uiActions = useMemo(() => new ConversationA2uiActions(agent, runtime.thread), [agent, runtime]);
    useLayoutEffect(() => a2uiActions.start(), [a2uiActions]);
    const toolResults = useMemo(() => new ConversationToolResultStore(agent, runtime.thread), [agent, runtime]);
    useLayoutEffect(() => {
      toolResults.start();
      return () => toolResults.stop();
    }, [toolResults]);
    const messageMetadata = useMemo(() => new ConversationMessageMetadataStore(agent, runtime.thread), [agent, runtime]);
    useLayoutEffect(() => {
      messageMetadata.start();
      return () => messageMetadata.stop();
    }, [messageMetadata]);
    useLayoutEffect(() => inputController?.attach(owner.inputSessionId, runtime), [owner, runtime, inputController]);
    useEffect(() => {
      // The initial controlled thread is already regular, so upstream does
      // not arm its new-thread trigger. Reuse the public title lifecycle once.
      if (item.remoteId === undefined) return;
      let requested = false;
      const updateTitle = () => {
        if (requested) return;
        const threads = outerRuntime.current?.threads;
        // Thread removal can notify the message subscription before effect cleanup.
        if (!threads?.getState().threadIds.includes(item.id)) return;
        const entry = threads.getItemById(item.id);
        const firstUser = runtime.thread.getState().messages.find(message => message.role === "user");
        if (!entry || entry.getState().title || !firstUser?.content.some(part => part.type === "text" && part.text.trim())) return;
        requested = true;
        void entry.generateTitle().catch(error => {
          requested = false;
          onError?.(error instanceof Error ? error : new Error(String(error)));
        });
      };
      const unsubscribe = runtime.thread.subscribe(updateTitle);
      updateTitle();
      return unsubscribe;
    }, [runtime, item.id, item.remoteId, onError]);
    const applicationEvents = useMemo(() => new ConversationApplicationEventSource(agent), [agent]);
    const commandForwarder = commandForwarderRef.current;
    const agentRuntime = useMemo(() => createConversationAgentRuntimeBridge<TState>({
      runtime, threadBinding: ownedBinding, applicationEvents, commandForwarder, onAbort: () => toolContinuation.cancel(),
      setComposerRunConfig: config => inputController?.setRunConfig
        ? inputController.setRunConfig(owner.inputSessionId, config)
        : runtime.thread.composer.setRunConfig(config),
      switchToNewThread: async () => {
        const threads = outerRuntime.current!.threads;
        if (threads.mainItem.getState().status === "new") await threads.mainItem.initialize();
        await threads.switchToNewThread();
      },
    }), [runtime, ownedBinding, applicationEvents, commandForwarder, toolContinuation]);
    bridgeRef.current = agentRuntime;
    const bridge = useMemo<ConversationRuntimeBridge<TState>>(() => ({
      agentRuntime, applicationEvents, observation: agentRuntime.observation, threadBinding, inputSessionId: owner.inputSessionId, messageMetadata, toolResults, a2uiActions,
      ...(frontendTools === undefined ? {} : { frontendTools: createConversationFrontendToolPort(frontendTools) }),
    }), [agentRuntime, applicationEvents, threadBinding, frontendTools, runtime, messageMetadata, toolResults, a2uiActions]);
    useLayoutEffect(() => {
      applicationEvents.start();
      agentRuntime.start();
      const unregister = sessions.register(item.id, bridge);
      const unregisterHost = registerHostThread(agentRuntime);
      return () => {
        unregisterHost?.();
        unregister();
        agentRuntime.stop();
        applicationEvents.stop();
      };
    }, [agentRuntime, applicationEvents, bridge, item.id, registerHostThread]);
    return runtime;
  }, [endpoint, requestEndpointOverride, unstable_agentFactory, threadBinding, persistence, sessions, optionsStore, registerHostThread, inputController]);
  // An unsent initial conversation uses the native draft lifecycle, just like
  // later new conversations, and only joins the list when first submitted.
  const [controlledThreadId, setControlledThreadId] = useState<string | undefined>(() =>
    threadBinding.getThreadIsNew?.(persistence.initialId) ? undefined : persistence.initialId,
  );
  const requestedId = threadNavigation === undefined ? controlledThreadId
    : threadNavigation.threadId === undefined ? undefined : persistence.routingId(threadNavigation.threadId);
  const requestedIdRef = useRef(requestedId);
  useLayoutEffect(() => { requestedIdRef.current = requestedId; }, [requestedId]);
  const assistantRuntime = useRemoteThreadListRuntime({
    adapter: persistence.adapter, runtimeHook, threadId: requestedId,
    onThreadIdChange(route) {
      setControlledThreadId(route);
      if (!threadNavigation) return;
      const id = route === undefined ? undefined : persistence.canonicalId(route);
      const next = id !== undefined && threadBinding.getThreadIsNew?.(id) ? undefined : id;
      const previous = threadNavigation.threadId;
      if (previous === next) return;
      threadNavigation.onChange(next, previous !== undefined && persistence.isDeleted(previous));
    },
  });
  outerRuntime.current = assistantRuntime;
  useEffect(() => {
    // Metadata refresh does not navigate or reload any mounted thread's history.
    let previous = threadBinding.getThreadListSnapshot?.();
    return threadBinding.subscribe(() => {
      const next = threadBinding.getThreadListSnapshot?.();
      if (next === previous) return;
      const pageUpdate = next?.revision !== undefined && next.revision === previous?.revision;
      previous = next;
      // The native loadMore call is already applying this page. Reloading here
      // invalidates that in-flight call and resets its cursor.
      if (pageUpdate) return;
      void assistantRuntime.threads.reload();
    });
  }, [assistantRuntime, threadBinding]);
  return (
    <AssistantRuntimeProvider runtime={assistantRuntime} {...(config === undefined ? {} : { config })}>
      <HostThreadNavigation runtime={assistantRuntime} sessions={sessions} persistence={persistence} />
      <CurrentConversationBridge sessions={sessions} persistence={persistence} threadBinding={threadBinding} transientMessages={transientMessageService} inputController={inputController}>
        <ComposedPresentContext.Provider value={readPresentRenderers(providedToolkit?.present)}>
          {children}
        </ComposedPresentContext.Provider>
      </CurrentConversationBridge>
    </AssistantRuntimeProvider>
  );
}

/** Observation registry only: never starts, switches, or keeps runtimes alive. */
class ConversationThreadSessions<TState> {
  private readonly bridges = new Map<string, ConversationRuntimeBridge<TState>>();
  private readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  get = (id: string) => this.bridges.get(id);
  getByIdentity = (id: string) => [...this.bridges.values()].find(bridge => bridge.agentRuntime.getSnapshot().conversation.id === id);
  register(id: string, bridge: ConversationRuntimeBridge<TState>) {
    this.bridges.set(id, bridge);
    this.listeners.forEach(listener => listener());
    return () => {
      if (this.bridges.get(id) !== bridge) return;
      this.bridges.delete(id);
      this.listeners.forEach(listener => listener());
    };
  }
}

function CurrentConversationBridge<TState>({ sessions, persistence, threadBinding, transientMessages, inputController, children }: {
  transientMessages: ConversationTransientMessageService;
  sessions: ConversationThreadSessions<TState>;
  persistence: ReturnType<typeof createConversationRemoteThreadListAdapter<TState>>;
  threadBinding: ConversationThreadBinding<TState>;
  inputController: ConversationInputController | undefined;
  children: ReactNode;
}) {
  const id = useAuiState(s => s.threads.mainThreadId);
  const aui = useAui();
  const bridge = useSyncExternalStore(sessions.subscribe, () => sessions.get(id), () => sessions.get(id));
  const previousBridge = useRef<ConversationRuntimeBridge<TState> | undefined>(undefined);
  if (bridge !== undefined) previousBridge.current = bridge;
  useLayoutEffect(() => {
    if (bridge === undefined) return;
    const item = aui.threads().item({ id }).getState();
    threadBinding.activateThread?.(persistence.identity(id, item.remoteId));
  }, [aui, id, persistence, threadBinding, bridge]);
  // Keep host services mounted during the upstream attachment commit. The new
  // session registers in layout, before the browser can receive another event.
  const currentBridge = bridge ?? previousBridge.current;
  if (currentBridge === undefined) return null;
  const InputProvider = inputController?.Provider;
  const content = (
    <ConversationRuntimeBridgeProvider bridge={currentBridge}>
      <ConversationComposerGuard bridge={currentBridge} transientMessages={transientMessages}>
        {children}
      </ConversationComposerGuard>
    </ConversationRuntimeBridgeProvider>
  );
  return InputProvider ? <InputProvider threadId={currentBridge.inputSessionId ?? currentBridge.agentRuntime.getSnapshot().conversation.id}>{content}</InputProvider> : content;
}

function ConversationComposerGuard<TState>({ bridge, transientMessages, children }: { bridge: ConversationRuntimeBridge<TState>; transientMessages: ConversationTransientMessageService; children: ReactNode }) {
  const snapshot = useSyncExternalStore(bridge.agentRuntime.subscribe, bridge.agentRuntime.getSnapshot, bridge.agentRuntime.getSnapshot);
  const commandDecisions = new Map<string, ConversationCommandDecisionBinding>();
  for (const execution of snapshot.executions) {
    const request = bridge.agentRuntime.getCommandDecisionRequest(execution.id);
    if (request !== undefined) commandDecisions.set(execution.id, {
      request,
      submit: decisionType => {
        if (bridge.agentRuntime.getCommandDecisionRequest(execution.id) !== request) {
          return Promise.reject(new Error('COMMAND_DECISION_REQUEST_CHANGED'));
        }
        return bridge.agentRuntime.submitCommandDecision(execution.id, decisionType);
      },
    });
  }
  const pendingToolCallIds = snapshot.run.status === "awaiting-input"
    ? snapshot.executions.filter(execution => execution.type === "tool" && execution.status === "awaiting-result").map(execution => execution.id)
    : [];
  return <ConversationTransientMessageProvider service={transientMessages} conversationId={snapshot.conversation.id}>
    <ConversationComposerGuardProvider awaitingReply={snapshot.run.status === "awaiting-input"} interruptKey={JSON.stringify([
      ...snapshot.interrupts.map(interrupt => interrupt.id),
      ...pendingToolCallIds,
    ].sort())}>
      <ConversationCommandDecisionProvider decisions={commandDecisions} scope={bridge}>
        {children}
      </ConversationCommandDecisionProvider>
    </ConversationComposerGuardProvider>
  </ConversationTransientMessageProvider>;
}
