/// <reference types="vite/client" />
import { createCreatorRuntimeCompositionReporter, createCreatorRuntimeDiagnosticReporter } from "../runtime-diagnostics/runtimeDiagnosticReporter.js";
import { createVisualObservationReporter } from "../visual-observation/VisualObservationReporter.js";
import { collectRuntimePresentation } from "./layoutPresentation.js";
import { AGENT_UI_OBSERVATION_EVENT, AGENT_UI_OBSERVATION_REQUEST_EVENT, HOST_DOCK_CONNECT, HOST_PREVIEW_CONNECT, isHostPreviewSession, isRuntimeObservationRequest, type RuntimeObservationRequest, type PreviewUploadResult } from "./protocol.js";

type Observation = (
  | { type: "runtime-composition"; composition: object & { appUIModelHash?: string; observedAt?: string } }
  | { type: "runtime-diagnostic"; diagnostic: object & { appUIModelHash?: string; instanceId?: string; kind?: string; eventName?: string } }
  | { type: "preview-committed"; appUIModelHash: string; root: HTMLElement }) & { agentId?: string };

/** Dev client only. Standalone Hosts render without a Creator connection. */
export function installCreatorHostPreviewBridge(): () => void {
  let disposeSession: () => void = () => undefined;
  let report: ((observation: Observation) => void) | undefined;
  let selectedAgentId: string | undefined;
  let preview: Extract<Observation, { type: "preview-committed" }> | undefined;
  let composition: Extract<Observation, { type: "runtime-composition" }> | undefined;
  const diagnostics = new Map<string, Extract<Observation, { type: "runtime-diagnostic" }>>();
  const observe = (event: Event) => {
    const observation = (event as CustomEvent<Observation>).detail;
    if (!observation || typeof observation !== "object") return;
    if (observation.agentId !== selectedAgentId) return;
    switch (observation.type) {
      case "preview-committed":
        if (!(observation.root instanceof HTMLElement) || !/^[a-f0-9]{64}$/.test(observation.appUIModelHash)) return;
        if (preview?.appUIModelHash !== observation.appUIModelHash) {
          if (composition?.composition.appUIModelHash !== observation.appUIModelHash) composition = undefined;
        }
        preview = observation;
        break;
      case "runtime-composition": composition = observation; break;
      case "runtime-diagnostic":
        diagnostics.set(`${observation.diagnostic.appUIModelHash}:${observation.diagnostic.kind}:${observation.diagnostic.instanceId}:${observation.diagnostic.eventName}`, observation);
        if (diagnostics.size > 128) diagnostics.delete(diagnostics.keys().next().value!);
        break;
      default: return;
    }
    report?.(observation);
  };
  const connect = (event: MessageEvent) => {
    if (!isHostPreviewSession(event.data?.session)) return;
    const dockFrame = document.getElementById("agent-ui-creator-dock")?.shadowRoot?.querySelector<HTMLIFrameElement>("#agent-ui-creator-frame");
    const fromDock = event.data.type === HOST_DOCK_CONNECT && dockFrame?.contentWindow != null &&
      event.source === dockFrame.contentWindow && event.origin === new URL(dockFrame.src, location.href).origin;
    const fromPreview = event.data.type === HOST_PREVIEW_CONNECT && window.parent !== window &&
      new URLSearchParams(location.search).has("creator-preview") && event.source === window.parent;
    if (!fromDock && !fromPreview) return;
    const session = event.data.session;
    const referrerOrigin = document.referrer ? new URL(document.referrer).origin : undefined;
    const parentKey = "agent-ui-creator:preview-parent-origin";
    let trustedParent: string | null = null;
    try { trustedParent = sessionStorage.getItem(parentKey); } catch { /* Storage can be unavailable. */ }
    // An iframe's own full reload uses the Host as referrer. Retain only an origin
    // previously authenticated against the initial parent referrer in this tab.
    const parentMatches = referrerOrigin === event.origin ||
      (referrerOrigin === location.origin && trustedParent === event.origin);
    if (event.origin !== session.creatorOrigin || (!fromDock && !parentMatches)) return;
    const port = event.ports[0];
    if (port === undefined) return;
    if (fromPreview) { try { sessionStorage.setItem(parentKey, event.origin); } catch { /* The current port still works. */ } }
    disposeSession();
    let running = false;
    const runStates = new Map<string, boolean>();
    const applySource = (source: unknown) => {
      if (running || !source || typeof source !== "object") return;
      const candidate = source as { agentId?: unknown };
      if (candidate.agentId !== undefined && (typeof candidate.agentId !== "string" || !candidate.agentId.trim() || candidate.agentId.length > 100)) return;
      const nextAgentId = candidate.agentId as string | undefined;
      const selectTarget = () => {
        if (nextAgentId !== selectedAgentId) { preview = undefined; composition = undefined; diagnostics.clear(); }
        selectedAgentId = nextAgentId;
      };
      if ("type" in source && source.type === "application") {
        selectTarget();
        delete (window as Window & { __agentUIPreviewEnvironment?: unknown }).__agentUIPreviewEnvironment;
        (window as Window & { __agentUIPreviewEnvironmentReady?: boolean }).__agentUIPreviewEnvironmentReady = true;
        document.getElementById("agent-ui-creator-dock")?.removeAttribute("data-connecting");
        window.dispatchEvent(new Event("agent-ui:preview-environment"));
        return;
      }
      const value = source as { identity?: string; runtimeEndpoint?: string; conversationDataEndpointOverride?: string; backendProxyPrefix?: string; agentId?: string };
      if (typeof value.identity !== "string" || typeof value.runtimeEndpoint !== "string") return;
      if (!["/__agent-ui/mock", "/__agent-ui/agent-proxy/run"].includes(value.runtimeEndpoint)) {
        try {
          const endpoint = new URL(value.runtimeEndpoint);
          if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash || value.backendProxyPrefix !== endpoint.origin) return;
        } catch { return; }
      }
      selectTarget();
      (window as Window & { __agentUIPreviewEnvironment?: unknown }).__agentUIPreviewEnvironment = value;
      (window as Window & { __agentUIPreviewEnvironmentReady?: boolean }).__agentUIPreviewEnvironmentReady = true;
      document.getElementById("agent-ui-creator-dock")?.removeAttribute("data-connecting");
      window.dispatchEvent(new Event("agent-ui:preview-environment"));
    };
    const runState = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      runStates.set(detail?.agentId ?? "", Boolean(detail?.running));
      running = [...runStates.values()].some(Boolean);
      port.postMessage({ type: "preview-running", running });
    };
    window.addEventListener("agent-ui:preview-run-state", runState);
    window.dispatchEvent(new Event("agent-ui:preview-run-request"));
    applySource(session.previewSource);
    let nextId = 0;
    const observationRequests = new Map<string, { request: RuntimeObservationRequest; requestedAt: number; previousObservedAt: number }>();
    let active = true;
    const pending = new Map<number, { resolve: (response: Response) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    const upload: typeof fetch = (_input, init) => new Promise<Response>((resolve, reject) => {
      if (!active) { reject(new Error("Preview session closed")); return; }
      const id = ++nextId;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("Preview upload timed out")); }, 15_000);
      pending.set(id, { resolve, reject, timer });
      port.postMessage({ id, endpoint: String(_input), body: String(init?.body ?? "") });
    });
    port.onmessage = (reply: MessageEvent<PreviewUploadResult>) => {
      const message = reply.data as unknown as { type?: string; source?: unknown; request?: unknown; requestId?: string };
      if (message.type === "business-page-url-request") {
        if (active && typeof message.requestId === "string") port.postMessage({ type: "business-page-url", requestId: message.requestId, pageUrl: location.href });
        return;
      }
      if (message.type === "preview-source") { applySource(message.source); return; }
      if (message.type === "runtime-observation-request") {
        if (session.runtimeDiagnostics && isRuntimeObservationRequest(message.request) && message.request.threadId === session.threadId) {
          observationRequests.set(message.request.requestId, { request: message.request, requestedAt: Date.now(), previousObservedAt: Date.parse(composition?.composition.observedAt ?? "") });
          if (observationRequests.size > 8) observationRequests.delete(observationRequests.keys().next().value!);
          // Collect live registrations/geometry. Never tag a cached replay as a response.
          window.dispatchEvent(new Event(AGENT_UI_OBSERVATION_REQUEST_EVENT));
        }
        return;
      }
      const request = pending.get(reply.data?.id);
      if (!request) return;
      pending.delete(reply.data.id);
      clearTimeout(request.timer);
      if (reply.data.error || typeof reply.data.status !== "number" || !Number.isInteger(reply.data.status) || reply.data.status < 200 || reply.data.status > 599) request.reject(new Error(reply.data.error || "Invalid preview response"));
      else request.resolve(new Response(null, { status: reply.data.status }));
    };
    port.start();
    const options = { workspaceId: session.workspaceId, threadId: session.threadId, fetch: upload };
    const diagnostic = createCreatorRuntimeDiagnosticReporter(options);
    const runtimeComposition = createCreatorRuntimeCompositionReporter(options);
    const visual = createVisualObservationReporter({ workspaceId: session.workspaceId, fetch: upload });
    report = observation => {
      if (observation.agentId !== selectedAgentId) return;
      if (observation.type === "runtime-diagnostic" && session.runtimeDiagnostics) diagnostic(observation.diagnostic);
      if (observation.type === "runtime-composition" && session.runtimeDiagnostics) {
        const observedAt = Date.parse(observation.composition.observedAt ?? "");
        const requests = [...observationRequests.values()].filter(pending => (pending.request.currentHashes ?? [pending.request.currentHash]).includes(observation.composition.appUIModelHash ?? "") &&
          observedAt >= pending.requestedAt && (!Number.isFinite(pending.previousObservedAt) || observedAt > pending.previousObservedAt));
        if (!requests.length) runtimeComposition(observation.composition);
        for (const { request } of requests) {
          const root = preview && preview.appUIModelHash === observation.composition.appUIModelHash ? preview.root : undefined;
          runtimeComposition(observation.composition, request.requestId, collectRuntimePresentation(root, observation.composition, request));
          observationRequests.delete(request.requestId);
        }
      }
      if (observation.type === "preview-committed" && session.visualObservation) visual(observation.appUIModelHash, observation.root);
    };
    disposeSession = () => {
      active = false;
      window.removeEventListener("agent-ui:preview-run-state", runState);
      report = undefined;
      port.close();
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(new Error("Preview session changed"));
      }
      pending.clear();
    };
    window.dispatchEvent(new Event(AGENT_UI_OBSERVATION_REQUEST_EVENT));
    // Replay after connecting, including observations published before the dev adapter loaded.
    if (preview?.root.isConnected) report(preview);
    if (composition) report(composition);
    for (const diagnostic of diagnostics.values()) report(diagnostic);
  };
  // Vite applies CSS without a React commit. Ask the live Runtime to collect a
  // new observation after the update; replay must retain its original timestamp.
  const afterUpdate = () => {
    if (report !== undefined) window.dispatchEvent(new Event(AGENT_UI_OBSERVATION_REQUEST_EVENT));
  };
  import.meta.hot?.on("vite:afterUpdate", afterUpdate);
  window.addEventListener(AGENT_UI_OBSERVATION_EVENT, observe);
  window.addEventListener("message", connect);
  window.dispatchEvent(new Event(AGENT_UI_OBSERVATION_REQUEST_EVENT));
  return () => {
    disposeSession();
    import.meta.hot?.off?.("vite:afterUpdate", afterUpdate);
    window.removeEventListener(AGENT_UI_OBSERVATION_EVENT, observe);
    window.removeEventListener("message", connect);
  };
}

const bridgeKey = "__agentUiCreatorHostPreviewDispose";
const bridgeWindow = window as Window & { [bridgeKey]?: () => void };
bridgeWindow[bridgeKey]?.();
bridgeWindow[bridgeKey] = installCreatorHostPreviewBridge();
