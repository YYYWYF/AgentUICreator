// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import type { RunAgentInput } from "@ag-ui/client";
import { afterEach, expect, it, vi } from "vitest";
import { AgentApplication, createAgentUIProject, createPluginCapabilityCatalog, type AgentProps } from "../src/ui/index.js";
import { AGENT_UI_THREAD_BINDING_SERVICE } from "../src/plugin-api/index.js";
import type { UIPluginDefinition } from "../src/contracts/index.js";
import type { ConversationDataSource } from "../../plugins/src/plugins/conversation-service/adapters/presentation/data-source.js";
import { createConversationService, createConversationThreadBindingFactory } from "../../plugins/src/plugins/conversation-service/adapters/presentation/service.js";

const cleanup: Array<() => void> = [];
afterEach(() => {
  act(() => { cleanup.splice(0).reverse().forEach(fn => fn()); });
  window.history.replaceState(null, "", "/");
});

async function until(ready: () => boolean) {
  for (let i = 0; i < 100 && !ready(); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(ready()).toBe(true);
}

async function fixture(props: AgentProps, controlled = false, data?: Pick<ConversationDataSource, "stream"> & { status?: string }) {
  let runtime!: AssistantRuntime;
  let select!: (id: string | undefined) => void;
  const get = vi.fn(async (id: string) => ({
    id, title: id, status: data?.status, history: { format: "langchain" as const, messages: [{ id: "question-" + id, type: "human", content: id }] },
  }));
  const service = createConversationService({ dataSource: {
    list: async () => ["first", "second"].map(id => ({ id, title: id })),
    get, delete: async () => {}, ...(data?.stream && { stream: data.stream }),
  } });
  await service.refresh();
  const factory = createConversationThreadBindingFactory(service);
  const history: UIPluginDefinition = {
    manifest: { id: "history", name: "History", description: "History", version: "1.0.0", capabilities: ["headless"] },
    provides: [AGENT_UI_THREAD_BINDING_SERVICE],
    setup: ({ services }) => services.provide(AGENT_UI_THREAD_BINDING_SERVICE, factory),
    Component: () => null,
  };
  const view: UIPluginDefinition = {
    manifest: { id: "view", name: "View", description: "View", version: "1.0.0" },
    Component: () => {
      runtime = useAui().threads.__internal_getAssistantRuntime!();
      return null;
    },
  };
  const project = createAgentUIProject({
    appUIModelSource: JSON.stringify({ applicationPlugins: [{ pluginId: "history" }], root: { type: "slot", plugins: [{ pluginId: "view" }] } }),
    capabilityCatalogRevision: "a".repeat(64),
    pluginCapabilityCatalog: createPluginCapabilityCatalog([history, view].map(definition => ({
      ...definition, provides: definition.provides ?? [], inject: [], optionalInject: [], loadDefinition: async () => definition,
    }))),
  });
  const root = createRoot(document.createElement("div"));
  cleanup.push(() => service.dispose(), () => root.unmount());
  function Host() {
    const [id, setId] = useState(props.threadId);
    select = setId;
    return <AgentApplication project={project} endpoint="/agent" {...props} {...(controlled ? {
      threadId: id, onThreadIdChange(next) { props.onThreadIdChange?.(next); setId(next); },
    } : {})} />;
  }
  await act(async () => root.render(<Host />));
  await until(() => !!runtime && (!runtime.thread.getState().isLoading || runtime.thread.getState().isRunning));
  return {
    runtime, get,
    select: async (id: string | undefined) => act(async () => select(id)),
    open: async (id: string) => act(async () => { await runtime.threads.switchToThread(id); }),
    draft: async () => act(async () => { await runtime.threads.switchToNewThread(); }),
    current: () => runtime.thread.getState().messages[0]?.id,
  };
}

const urlId = () => new URL(window.location.href).searchParams.get("threadId");

it("reopens a link, preserves host state and navigates back and forward without reloading mounted threads", async () => {
  window.history.replaceState({ host: true }, "", "/orders?order=9&threadId=first#tab");
  const f = await fixture({ syncThreadToUrl: true });
  await until(() => f.current() === "question-first");
  const length = window.history.length;
  await f.open("second");
  await until(() => f.current() === "question-second");
  expect(urlId()).toBe("second");
  expect(window.history.length).toBe(length + 1);
  expect(window.history.state).toEqual({ host: true });
  window.history.back();
  await until(() => f.current() === "question-first");
  window.history.forward();
  await until(() => f.current() === "question-second");
  expect(f.get.mock.calls.map(([id]) => id)).toEqual(["first", "second"]);
  await f.draft();
  expect(window.location.pathname + window.location.search + window.location.hash).toBe("/orders?order=9#tab");
});

it("uses controlled business IDs without echoing host changes or touching the URL", async () => {
  window.history.replaceState(null, "", "/?threadId=unrelated");
  const change = vi.fn();
  const f = await fixture({ threadId: "first", onThreadIdChange: change }, true);
  await until(() => f.current() === "question-first");
  await f.select("second");
  await until(() => f.current() === "question-second");
  expect(change).not.toHaveBeenCalled();
  await f.open("first");
  await f.draft();
  expect(change.mock.calls).toEqual([["first"], [undefined]]);
  expect(urlId()).toBe("unrelated");
});

it.each([undefined, "业务/one+two"])("replaces a draft only after RUN_STARTED, with the actual ID (%s)", async assigned => {
  let accept!: () => void;
  const wait = new Promise<void>(resolve => { accept = resolve; });
  let sent: string | undefined;
  const f = await fixture({
    syncThreadToUrl: true,
    beforeRequest: assigned ? () => ({ threadId: assigned }) : undefined,
    fetch: async (_url, init) => {
      const { threadId, runId } = JSON.parse(String(init.body)) as RunAgentInput;
      sent = threadId;
      await wait;
      const events = ["RUN_STARTED", "RUN_FINISHED"].map(type => ({ type, threadId, runId }));
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  const length = window.history.length;
  await act(async () => { f.runtime.thread.append("hello"); });
  await until(() => !!sent);
  expect(urlId()).toBeNull();
  await act(async () => accept());
  await until(() => !f.runtime.thread.getState().isRunning);
  expect(urlId()).toBe(assigned ?? sent);
  expect(window.history.length).toBe(length);
  const question = f.current();
  await f.open("first");
  window.history.back();
  await until(() => f.current() === question);
  expect(f.get.mock.calls.map(([id]) => id)).toEqual(["first"]);
  await act(async () => { await f.runtime.threads.mainItem.delete(); });
  expect(urlId()).not.toBe(sent);
});

it("does not let a background acknowledgement move the active URL", async () => {
  let accept!: () => void;
  const wait = new Promise<void>(resolve => { accept = resolve; });
  const fetch = vi.fn<NonNullable<AgentProps["fetch"]>>(async (_url, init) => {
    const { threadId, runId } = JSON.parse(String(init.body)) as RunAgentInput;
    await wait;
    return new Response(["RUN_STARTED", "RUN_FINISHED"].map(type =>
      `data: ${JSON.stringify({ type, threadId, runId })}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const f = await fixture({ syncThreadToUrl: true, fetch, beforeRequest: () => ({ threadId: "background" }) });
  await act(async () => { f.runtime.thread.append("Question"); });
  await until(() => fetch.mock.calls.length === 1);
  const localId = f.runtime.threads.getState().mainThreadId;
  await f.open("first");
  await act(async () => accept());
  await until(() => !f.runtime.threads.getById(localId).getState().isRunning);
  expect(urlId()).toBe("first");
  await f.open(localId);
  expect(urlId()).toBe("background");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps existing initialThreadId behavior when URL sync is off", async () => {
  window.history.replaceState(null, "", "/?threadId=second");
  const f = await fixture({ initialThreadId: "first" });
  await until(() => f.current() === "question-first");
  await f.draft();
  expect(urlId()).toBe("second");
});

const sseHeaders = { "Content-Type": "text/event-stream; charset=utf-8" };
const frame = (event: object) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\r\n\r\n`);
const run = { threadId: "first", runId: "original-run" };

it("restores the question from the URL, replays the current turn and follows live SSE without resending", async () => {
  window.history.replaceState(null, "", "/?threadId=first");
  const send = vi.fn<NonNullable<AgentProps["fetch"]>>();
  const error = vi.fn();
  const beforeRequest = vi.fn();
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const stream = vi.fn<NonNullable<ConversationDataSource["stream"]>>(async () =>
    new Response(new ReadableStream<Uint8Array>({ start(controller) {
      writer = controller;
      controller.enqueue(frame({ type: "RUN_STARTED", ...run }));
      controller.enqueue(frame({ type: "TEXT_MESSAGE_START", messageId: "answer", role: "assistant" }));
      controller.enqueue(frame({ type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: "前半段" }));
    } }), { headers: sseHeaders }));
  const f = await fixture({ syncThreadToUrl: true, fetch: send, beforeRequest, onError: error }, false, { status: "running", stream });
  const messages = () => f.runtime.thread.getState().messages;
  const text = () => messages().flatMap(message => message.content.map(part => part.type === "text" ? part.text : "")).join("");
  await until(() => text() === "first前半段");
  expect(f.runtime.thread.getState().isRunning).toBe(true);
  await act(async () => {
    writer.enqueue(frame({ type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: "后半段" }));
    writer.enqueue(frame({ type: "TEXT_MESSAGE_END", messageId: "answer" }));
    writer.enqueue(frame({ type: "RUN_FINISHED", ...run }));
    writer.close();
  });
  await until(() => !f.runtime.thread.getState().isRunning);
  expect(text()).toBe("first前半段后半段");
  expect(messages().map(message => message.role)).toEqual(["user", "assistant"]);
  expect(stream).toHaveBeenCalledExactlyOnceWith("first", { signal: expect.any(AbortSignal) });
  expect(f.get).toHaveBeenCalledTimes(1);
  expect(beforeRequest).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each(["idle", "missing", "failure", "cancel"] as const)("rejoins only explicitly running history and never retries as a send (%s)", async mode => {
  const send = vi.fn<NonNullable<AgentProps["fetch"]>>();
  const error = vi.fn();
  const stream = vi.fn<NonNullable<ConversationDataSource["stream"]>>(async (_id, { signal }) => {
    if (mode !== "cancel") return new Response("unavailable", { status: 503 });
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(frame({ type: "RUN_STARTED", ...run }));
      signal.addEventListener("abort", () => controller.close(), { once: true });
    } }), { headers: sseHeaders });
  });
  const f = await fixture({
    initialThreadId: "first", fetch: send, onError: error,
  }, false, { status: mode === "idle" ? "idle" : "running", ...(mode === "missing" ? {} : { stream }) });
  await until(() => f.current() === "question-first");
  if (mode === "failure") await until(() => error.mock.calls.length > 0);
  if (mode === "cancel") {
    await until(() => stream.mock.calls.length === 1);
    await act(async () => { f.runtime.thread.cancelRun(); });
    await until(() => stream.mock.calls[0]?.[1].signal.aborted === true);
  }
  expect(f.current()).toBe("question-first");
  expect(stream).toHaveBeenCalledTimes(mode === "failure" || mode === "cancel" ? 1 : 0);
  expect(send).not.toHaveBeenCalled();
});

it("keeps a completed replayed tool read-only and routes the next user turn to normal send", async () => {
  const execute = vi.fn(async () => ({ ok: true }));
  const send = vi.fn<NonNullable<AgentProps["fetch"]>>(async (_url, init) => {
    const { threadId, runId } = JSON.parse(String(init.body)) as RunAgentInput;
    return new Response(new Blob(["RUN_STARTED", "RUN_FINISHED"].map(type =>
      `data: ${JSON.stringify({ type, threadId, runId })}\n\n`)), { headers: sseHeaders });
  });
  const stream = vi.fn(async () => {
    const events = [
      { type: "RUN_STARTED", ...run },
      { type: "TOOL_CALL_START", toolCallName: "open_ticket", toolCallId: "done", parentMessageId: "answer" },
      { type: "TOOL_CALL_ARGS", toolCallId: "done", delta: "{}" },
      { type: "TOOL_CALL_END", toolCallId: "done" },
      { type: "TOOL_CALL_RESULT", toolCallId: "done", messageId: "result", role: "tool", content: "saved" },
      { type: "RUN_FINISHED", ...run },
    ];
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: sseHeaders });
  });
  const f = await fixture({
    initialThreadId: "first", fetch: send,
    toolkit: { open_ticket: {
      type: "frontend", description: "Open ticket", parameters: { type: "object", properties: {} },
      execute, render: () => null,
    } },
  }, false, { status: "running", stream });
  await until(() => stream.mock.calls.length === 1 && !f.runtime.thread.getState().isRunning);
  const tool = f.runtime.thread.getState().messages.find(message => message.role === "assistant");
  expect(tool?.content).toContainEqual(expect.objectContaining({ type: "tool-call", toolCallId: "done", result: "saved" }));
  expect(execute).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await act(async () => { f.runtime.thread.append("Next question"); });
  await until(() => send.mock.calls.length > 0 && !f.runtime.thread.getState().isRunning);
  expect(stream).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[0]).toBe("/agent");
});
