import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import type { RunAgentInput } from "@ag-ui/client";
import { describe, expect, it, vi } from "vitest";
import {
  AgentUIProvider, AgentUIConversationBinding, useAgent,
  ConversationRuntimeProvider, createEphemeralConversationThreadBinding,
  createAgentUIFrontendTools,
  type AgentUIHost, type AgentUIContext, type AgentUISendOptions,
  type ConversationRuntimeProviderProps } from "../src/public.js";
import { useConversationRuntimeBridge, type ConversationRuntimeBridge } from '../src/ConversationRuntimeBridgeContext.js';

async function until(predicate: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error("CTX_REQUEST_DID_NOT_SETTLE");
}

import { useConversationA2uiAction } from '../src/plugin-api/a2ui.js';
import { isA2uiActionContinuation } from '../src/compatibility/conversation-a2ui-actions.js';

type Reply = (input: RunAgentInput, index: number) => Record<string, unknown>[];
async function fixture(ctx?: AgentUIContext, reply?: Reply, beforeRequest?: ConversationRuntimeProviderProps['beforeRequest'],
  toolkit?: ConversationRuntimeProviderProps['toolkit']) {
  const requests: RunAgentInput[] = [], urls: string[] = [];
  const errors = vi.fn();
  let host!: AgentUIHost, native!: AssistantRuntime, bridge!: ConversationRuntimeBridge;
  let sendAction!: (action: Readonly<Record<string, unknown>>) => void;
  function Capture() {
    host = useAgent();
    sendAction = useConversationA2uiAction();
    native = useAui().threads.__internal_getAssistantRuntime!();
    bridge = useConversationRuntimeBridge();
    return <AgentUIConversationBinding />;
  }
  const binding = createEphemeralConversationThreadBinding();
  const tools = createAgentUIFrontendTools([{ name: "probe", description: "probe", inputSchema: { type: "object", properties: {} }, execute: async () => ({ ok: true }) }]);
  const fetch: NonNullable<ConversationRuntimeProviderProps["fetch"]> = async (url, init) => {
    const input = JSON.parse(String(init.body)) as RunAgentInput;
    requests.push(input); urls.push(url);
    const run = { threadId: input.threadId, runId: input.runId };
    const frames = reply?.(input, requests.length) ?? [];
    const terminal = frames.some(frame => frame.type === "RUN_FINISHED" || frame.type === "RUN_ERROR");
    const body = [ { type: "RUN_STARTED", ...run }, ...frames,
      ...(terminal ? [] : [{ type: "RUN_FINISHED", ...run, outcome: { type: "success" } }]) ];
    return new Response(body.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
  };
  const view = (ctx: AgentUIContext | undefined) => <AgentUIProvider>
    <ConversationRuntimeProvider endpoint="https://example.test/agent" ctx={ctx} fetch={fetch}
      threadBinding={binding} frontendTools={tools} toolkit={toolkit} onError={errors} beforeRequest={beforeRequest}
      getRunContext={() => [{ description: "independent", value: "context" }]}><Capture /></ConversationRuntimeProvider>
  </AgentUIProvider>;
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(view(ctx)); });
  await until(() => host?.getSnapshot().status === "ready" && !native.thread.getState().isLoading);
  async function settle(action: () => Promise<void>) {
    let sent!: Promise<void>;
    const count = requests.length;
    await act(async () => { sent = action(); void sent.catch(() => {}); });
    await until(() => requests.length > count && !native.thread.getState().isRunning);
    await sent;
  }
  return {
    requests, urls, errors, settle,
    action: (action: Readonly<Record<string, unknown>>) => settle(async () => { sendAction(action); }),
    triggerA2ui: (action: Readonly<Record<string, unknown>>) => act(async () => { sendAction(action); }),
    get host() { return host; }, get native() { return native; }, get bridge() { return bridge; },
    send: (text: string, options?: AgentUISendOptions) => settle(() => host.sendMessage(text, options)),
    update: async (ctx?: AgentUIContext) => { await act(async () => tree.update(view(ctx))); },
    close: async () => { await act(async () => tree.unmount()); },
  };
}

describe("default and per-send forwardedProps.ctx", () => {
  it("shallowly merges defaults, preserves null and keeps context/config independent", async () => {
    const f = await fixture({ tenant: "one", scene: "default", nested: { a: 1, b: 2 }, list: [1, 2], cleared: "value" });
    try {
      await f.send("analyze", { endpoint: "https://example.test/workflow", ctx: { scene: "send", nested: { c: 3 }, list: [3], cleared: null } });
      expect(f.requests[0]!.forwardedProps).toEqual({ ctx: { tenant: "one", scene: "send", nested: { c: 3 }, list: [3], cleared: null } });
      expect(f.urls[0]).toBe("https://example.test/workflow");
      expect(f.requests[0]!.context).toEqual([{ description: "independent", value: "context" }]);
      expect(f.requests[0]!.messages).toMatchObject([{ role: "user", content: "analyze" }]);
      await f.send("next", { ctx: {} });
      expect(f.requests[1]!.forwardedProps.ctx.scene).toBe("default");
      expect(f.urls[1]).toBe("https://example.test/agent");
      expect(f.errors).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it("updates defaults without replacing the Thread and omits empty ctx", async () => {
    const f = await fixture({ version: 1 });
    try {
      await f.send("one");
      const id = f.requests[0]!.threadId;
      await f.update({ version: 2 });
      await f.send("two");
      await f.update({});
      await f.send("empty");
      await f.update();
      await f.send("removed");
      expect(f.requests.map(input => input.forwardedProps.ctx)).toEqual([{ version: 1 }, { version: 2 }, undefined, undefined]);
      expect(f.requests.every(input => input.threadId === id)).toBe(true);
      expect(f.native.thread.getState().messages.filter(message => message.role === "user")).toHaveLength(4);
    } finally { await f.close(); }
  });

  it("sends defaults and per-send data using standard JSON conversion", async () => {
    const f = await fixture({
      date: new Date("2026-12-09T00:00:00.000Z"), omitted: undefined, fn: () => 1,
    });
    try {
      await f.send("converted", { ctx: {
        selectedAt: new Date("2026-12-09T01:00:00.000Z"), omitted: undefined,
        numbers: [NaN, Infinity], list: [undefined, () => 1],
        custom: { toJSON: () => ({ id: "one" }) },
      } });
      expect(f.requests[0]!.forwardedProps.ctx).toEqual({
        date: "2026-12-09T00:00:00.000Z", selectedAt: "2026-12-09T01:00:00.000Z",
        numbers: [null, null], list: [null, null], custom: { id: "one" },
      });
      expect(f.errors).not.toHaveBeenCalled();
    } finally { await f.close(); }
  });

  it("snapshots per-send ctx, restores it on retry and keeps message branches isolated", async () => {
    const f = await fixture({ tenant: "one" });
    try {
      const ctx = { order: { id: "first" } };
      const sending = f.send("first", { ctx });
      ctx.order.id = "mutated";
      await sending;
      // Retry an earlier user turn after visiting a different message branch.
      const firstUser = f.native.thread.getState().messages.find(message => message.role === "user")!;
      await f.send("second", { ctx: { order: { id: "second" } } });
      await f.settle(async () => { f.native.thread.startRun({ parentId: firstUser.id }); });
      expect(f.requests.at(-1)!.forwardedProps.ctx).toEqual({ tenant: "one", order: { id: "first" } });
      await f.send("fresh");
      expect(f.requests.at(-1)!.forwardedProps.ctx).toEqual({ tenant: "one" });
    } finally { await f.close(); }
  });

  it("retains overrides through a frontend-tool continuation", async () => {
    const f = await fixture({ tenant: "one" }, (_input, index) => index === 1 ? [
      { type: "TOOL_CALL_START", toolCallId: "probe-1", toolCallName: "probe", parentMessageId: "answer-1" },
      { type: "TOOL_CALL_ARGS", toolCallId: "probe-1", delta: "{}" },
      { type: "TOOL_CALL_END", toolCallId: "probe-1" },
    ] : []);
    try {
      await f.send("tool", { ctx: { order: "one" } });
      await until(() => f.requests.length === 2 && !f.native.thread.getState().isRunning);
      expect(f.requests.map(input => input.forwardedProps.ctx)).toEqual([{ tenant: "one", order: "one" }, { tenant: "one", order: "one" }]);
      expect(f.requests[1]!.messages).toMatchObject([{ role: "tool", toolCallId: "probe-1" }]);
      await f.send("fresh");
      expect(f.requests[2]!.forwardedProps.ctx).toEqual({ tenant: "one" });
    } finally { await f.close(); }
  });

  it("forwards Composer options without polluting the next draft", async () => {
    const f = await fixture({ tenant: "one" });
    try {
      await act(async () => f.native.thread.composer.setText("draft"));
      await f.settle(() => f.host.sendComposer({ ctx: { source: "composer" } }));
      expect(f.requests[0]!.forwardedProps.ctx).toEqual({ tenant: "one", source: "composer" });
      await act(async () => f.native.thread.composer.setText("next draft"));
      await f.settle(() => f.host.sendComposer());
      expect(f.requests[1]!.forwardedProps.ctx).toEqual({ tenant: "one" });
    } finally { await f.close(); }
  });

  it("uses fresh defaults and the original single-send snapshot on interrupt resume", async () => {
    const f = await fixture({ tenant: "before", order: "default" }, (input, index) => index === 1 ? [
      { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId,
        outcome: { type: "interrupt", interrupts: [{ id: "confirm", reason: "confirmation" }] } },
    ] : []);
    try {
      const ctx = { order: { id: "original" } };
      await f.send("approve", { ctx });
      ctx.order.id = "changed";
      await f.update({ tenant: "after", order: "new default" });
      await f.settle(() => f.host.resumeInterrupts([{ interruptId: "confirm", status: "resolved", payload: { approved: true } }]));
      expect(f.requests[1]!.forwardedProps.ctx).toEqual({ tenant: "after", order: { id: "original" } });
      expect(f.requests[1]!.messages).toEqual([]);
      expect(f.requests[1]!.resume).toEqual([{ interruptId: "confirm", status: "resolved", payload: { approved: true } }]);
      await f.send("fresh");
      expect(f.requests[2]!.forwardedProps.ctx).toEqual({ tenant: "after", order: "new default" });
    } finally { await f.close(); }
  });

  it("isolates an interrupted background Thread and other Agent providers", async () => {
    const f = await fixture({ tenant: "A" }, (input, index) => index === 1 ? [
      { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId,
        outcome: { type: "interrupt", interrupts: [{ id: "confirm", reason: "confirmation" }] } },
    ] : []);
    const other = await fixture({ tenant: "B" });
    try {
      await f.send("old", { ctx: { turn: "old" } });
      const oldId = f.requests[0]!.threadId;
      let creating!: Promise<string>;
      await act(async () => { creating = f.host.createThread(); });
      const createdThread = await creating;
      await f.send("new", { ctx: { turn: "new" } });
      const newId = f.requests[1]!.threadId;
      expect(newId).toBe(createdThread);
      expect(newId).not.toBe(oldId);
      await f.settle(() => f.host.thread(oldId).resumeInterrupts([{ interruptId: "confirm", status: "resolved" }]));
      await until(() => f.requests.length === 3);
      expect(f.requests[2]!.threadId).toBe(oldId);
      expect(f.requests[2]!.forwardedProps.ctx).toEqual({ tenant: "A", turn: "old" });
      expect(f.host.getSnapshot().runtime?.conversation.id).toBe(newId);
      await f.settle(() => f.host.thread(newId).sendMessage("new thread fresh"));
      expect(f.requests[3]!.forwardedProps.ctx).toEqual({ tenant: "A" });
      await other.send("other");
      expect(other.requests[0]!.forwardedProps.ctx).toEqual({ tenant: "B" });
    } finally { await f.close(); await other.close(); }
  });

  it("does not leak overrides after a failed run", async () => {
    const f = await fixture({ tenant: "one" }, (_input, index) => index === 1 ? [
      { type: "RUN_ERROR", message: "probe failed", code: "PROBE_FAILED" },
    ] : []);
    try {
      await expect(f.send("fail", { ctx: { once: true } })).rejects.toThrow("probe failed");
      await f.send("fresh");
      expect(f.requests[1]!.forwardedProps.ctx).toEqual({ tenant: "one" });
    } finally { await f.close(); }
  });

  it("rejects invalid per-send data before appending a user message", async () => {
    const f = await fixture();
    try {
      await expect(f.host.sendMessage("invalid", { ctx: { value: BigInt(1) } })).rejects.toMatchObject({ code: "AGENT_UI_INVALID_CTX" });
      expect(f.requests).toHaveLength(0);
      expect(f.native.thread.getState().messages).toHaveLength(0);
      await f.send("fresh");
      expect(f.requests[0]!.forwardedProps).not.toHaveProperty("ctx");
    } finally { await f.close(); }
  });

  it("preserves native forwarded settings and puts business fields in ctx", async () => {
    const f = await fixture({ tenant: "one" });
    const unregister = f.native.registerModelContextProvider({ getModelContext: () => ({ callSettings: { temperature: 0.4 } }) });
    try {
      await f.settle(async () => {
        f.native.thread.append({ role: "user", content: [{ type: "text", text: "native" }], runConfig: { custom: { source: "native" } } });
      });
      expect(f.requests[0]!.forwardedProps).toEqual({ temperature: 0.4, ctx: { source: "native", tenant: "one" } });
    } finally { unregister(); await f.close(); }
  });

  it("reports invalid defaults without issuing a request and recovers after props update", async () => {
    const f = await fixture({ value: BigInt(1) });
    try {
      let sent!: Promise<void>;
      await act(async () => { sent = f.host.sendMessage("invalid default"); void sent.catch(() => {}); });
      await expect(sent).rejects.toMatchObject({ code: "AGENT_UI_INVALID_CTX" });
      expect(f.requests).toHaveLength(0);
      expect(f.errors).toHaveBeenCalledWith(expect.objectContaining({ code: "AGENT_UI_INVALID_CTX" }));
      await f.update({ valid: true });
      await f.send("fresh");
      expect(f.requests[0]!.forwardedProps.ctx).toEqual({ valid: true });
    } finally { await f.close(); }
  });
});

it.each([false, true])('continues an A2UI card with text=%s without resending the user or losing workflow routing', async withText => {
  const f = await fixture({ tenant: 'host' }, (_input, index) => [
    ...(withText ? [{ type: 'TEXT_MESSAGE_START', messageId: `text-${index}`, role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: `text-${index}`, delta: 'Status' },
      { type: 'TEXT_MESSAGE_END', messageId: `text-${index}` }] : []),
    { type: 'ACTIVITY_SNAPSHOT', messageId: 'panel', activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: [
      { version: 'v0.9', createSurface: { surfaceId: 'status' } },
      { version: 'v0.9', updateComponents: { surfaceId: 'status', components: [{ id: 'root', component: 'Button', label: 'Continue', action: { name: 'continue' } }] } },
    ] } },
  ]);
  try {
    await f.send('Show panel', { endpoint: 'https://example.test/workflow', ctx: { scene: 'panel' } });
    await f.action({ type: 'a2ui:action', surfaceId: 'status', sourceComponentId: 'root', name: 'continue' });
    expect(f.requests).toHaveLength(2);
    expect(f.requests[1]!.messages).toEqual([]);
    expect(f.requests[1]!.forwardedProps).toMatchObject({ ctx: { tenant: 'host', scene: 'panel' },
      a2uiAction: { userAction: { surfaceId: 'status', name: 'continue' } } });
    expect(f.urls).toEqual(['https://example.test/workflow', 'https://example.test/workflow']);
    expect(f.requests[0]!.threadId).toBe(f.requests[1]!.threadId);
    expect(f.native.thread.getState().messages.filter(message => message.role === 'user')).toHaveLength(1);
    await f.send('New turn');
    expect(f.requests[2]!.forwardedProps.a2uiAction).toBeUndefined();
    expect(f.urls[2]).toBe('https://example.test/agent');
    expect(f.errors).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it('identifies cards from live activity without granting submission to a transcript snapshot', async () => {
  const operations = [
    { version: 'v0.9', createSurface: { surfaceId: 'status' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'status', components: [{ id: 'root', component: 'Button', label: 'Continue', action: { name: 'continue' } }] } },
  ];
  const activity = { activityType: 'a2ui-surface', content: { a2ui_operations: operations } };
  const f = await fixture(undefined, (_input, index) => index === 1
    ? [{ type: 'ACTIVITY_SNAPSHOT', messageId: 'activity', ...activity }]
    : [{ type: 'MESSAGES_SNAPSHOT', messages: [
      { role: 'assistant', id: 'saved', content: 'Saved card' },
      { role: 'activity', id: 'saved-activity', ...activity },
    ] }]);
  function lastA2uiArtifact(): unknown {
    const part = f.native.thread.getState().messages.at(-1)?.content.find(candidate =>
      candidate.type === 'tool-call' && candidate.toolCallId === 'a2ui:status');
    expect(part?.type).toBe('tool-call');
    return part?.type === 'tool-call' ? part.artifact : undefined;
  }
  try {
    await f.send('Show live card');
    const live = lastA2uiArtifact();
    expect(f.bridge.toolResults?.isLiveArtifact(live)).toBe(true);
    await f.send('Restore transcript');
    expect(f.bridge.toolResults?.isLiveArtifact(lastA2uiArtifact())).toBe(false);
    expect(f.bridge.toolResults?.isLiveArtifact(live)).toBe(false);
  } finally { await f.close(); }
});

it.each(['error', 'cancelled', 'transport', 'beforeRequest', 'manual cancel'] as const)('keeps a live A2UI card available after %s and retires it after a successful retry', async failure => {
  const callId = 'a2ui:status';
  const operations = [
    { version: 'v0.9', createSurface: { surfaceId: 'status' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'status', components: [{ id: 'root', component: 'Button', label: 'Continue', action: 'continue' }] } },
  ];
  const event = (items: unknown[]) => ({ type: 'ACTIVITY_SNAPSHOT', activityType: 'a2ui-surface', messageId: 'activity', content: { a2ui_operations: items } });
  let attempts = 0;
  const f = await fixture(undefined, (input, index) => {
    if (index === 1) return [event(operations), { ...event([{ version: 'v0.9', deleteSurface: { surfaceId: 'status' } }]), replace: false }];
    if (index !== 2) return [];
    if (failure === 'transport') throw Error('Transport unavailable');
    if (failure === 'error') return [{ type: 'RUN_ERROR', message: 'Cannot save' }];
    if (failure === 'beforeRequest' || failure === 'manual cancel') return [];
    return [{ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId, outcome: { type: 'cancelled' } }];
  }, async (input, { signal }) => {
    if (!input.forwardedProps.a2uiAction || ++attempts > 1) return;
    if (failure === 'beforeRequest') throw Error('Request vetoed');
    if (failure === 'manual cancel') await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  try {
    await f.send('Show live card');
    const part = f.native.thread.getState().messages.flatMap(message => message.role === 'assistant' ? message.content : []).find(candidate =>
      candidate.type === 'tool-call' && candidate.toolCallId === callId);
    const artifact = part?.type === 'tool-call' ? part.artifact : undefined;
    const action = { type: 'a2ui:action', name: 'continue', surfaceId: 'status', sourceComponentId: 'root' };
    expect(f.bridge.toolResults?.isLiveArtifact(artifact)).toBe(true);
    if (failure === 'beforeRequest' || failure === 'manual cancel') {
      await f.triggerA2ui(action);
      await until(() => attempts === 1);
      if (failure === 'manual cancel') await act(async () => { f.native.thread.cancelRun(); });
      await until(() => !f.native.thread.getState().isRunning);
      expect(f.requests).toHaveLength(1);
    } else await f.action(action);
    expect(f.bridge.toolResults?.isLiveArtifact(artifact)).toBe(true);
    await f.action(action);
    expect(f.bridge.toolResults?.isLiveArtifact(artifact)).toBe(false);
    expect(f.requests).toHaveLength(failure === 'beforeRequest' || failure === 'manual cancel' ? 2 : 3);
  } finally { await f.close(); }
});

it('keeps actions on the current Agent when two providers display the same Surface ID', async () => {
  const reply: Reply = (_input, index) => index === 1 ? [{
    type: 'ACTIVITY_SNAPSHOT', messageId: 'shared', activityType: 'a2ui-surface',
    content: { a2ui_operations: [
      { version: 'v0.9', createSurface: { surfaceId: 'shared' } },
      { version: 'v0.9', updateComponents: { surfaceId: 'shared', components: [{ id: 'root', component: 'Button', label: 'Continue', action: 'continue' }] } },
    ] },
  }] : [];
  const first = await fixture({ tenant: 'first' }, reply);
  const second = await fixture({ tenant: 'second' }, reply);
  const toolCallId = 'a2ui:shared';
  function artifact(runtime: AssistantRuntime) {
    const part = runtime.thread.getState().messages.at(-1)?.content.find(candidate =>
      candidate.type === 'tool-call' && candidate.toolCallId === toolCallId);
    return part?.type === 'tool-call' ? part.artifact : undefined;
  }
  try {
    await first.send('Show first');
    await second.send('Show second');
    const firstArtifact = artifact(first.native);
    const secondArtifact = artifact(second.native);
    expect(first.bridge.toolResults?.isLiveArtifact(firstArtifact)).toBe(true);
    expect(second.bridge.toolResults?.isLiveArtifact(firstArtifact)).toBe(false);
    await first.action({ type: 'a2ui:action', surfaceId: 'shared', sourceComponentId: 'root', name: 'continue' });
    expect(first.requests[1]).toMatchObject({ threadId: first.requests[0]?.threadId, forwardedProps: { ctx: { tenant: 'first' } } });
    expect(second.requests).toHaveLength(1);
    expect(second.bridge.toolResults?.isLiveArtifact(secondArtifact)).toBe(true);
  } finally { await first.close(); await second.close(); }
});

it('rejects malformed A2UI continuation envelopes', () => {
  expect(isA2uiActionContinuation(undefined)).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: null })).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: [] })).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: { userAction: undefined } })).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: { userAction: null } })).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: { userAction: [] } })).toBe(false);
  expect(isA2uiActionContinuation({ a2uiAction: { userAction: { name: 'confirm' } } })).toBe(true);
});

const activityCard = (name: string) => ({
  type: 'ACTIVITY_SNAPSHOT', messageId: 'panel', activityType: 'a2ui-surface', replace: true,
  content: { a2ui_operations: [
    { version: 'v0.9', createSurface: { surfaceId: 'status' } },
    { version: 'v0.9', updateComponents: { surfaceId: 'status', components: [
      { id: 'root', component: 'Button', label: name, action: { name } },
    ] } },
  ] },
});

function cardArtifacts(runtime: AssistantRuntime): unknown[] {
  return runtime.thread.getState().messages.flatMap(message => message.role === 'assistant'
    ? message.content.flatMap(part => part.type === 'tool-call' && part.toolCallId === 'a2ui:status' ? [part.artifact] : []) : []);
}

it.each(['error', 'cancelled', 'interrupt', 'question'])('does not grant actions for a card followed by %s', async reason => {
  const f = await fixture(undefined, input => [
    activityCard('confirm'),
    ...(reason === 'question' ? [
      { type: 'TOOL_CALL_START', toolCallId: 'question', toolCallName: 'ask_user_question' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'question', delta: '{}' },
      { type: 'TOOL_CALL_END', toolCallId: 'question' },
    ] : reason === 'error' ? [{ type: 'RUN_ERROR', message: 'incomplete' }] : [
      { type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId,
        outcome: reason === 'interrupt' ? { type: reason, interrupts: [{ id: 'approval', reason: 'confirm' }] } : { type: reason } },
    ]),
  ], undefined, reason === 'question' ? {
    ask_user_question: { type: 'human', description: 'Choose', parameters: { type: 'object' }, render: () => null },
  } : undefined);
  try {
    const response = f.send('Show card');
    if (reason === 'error') await expect(response).rejects.toThrow('incomplete');
    else await response;
    const artifacts = cardArtifacts(f.native);
    expect(artifacts).toHaveLength(1);
    expect(f.bridge.toolResults?.isLiveArtifact(artifacts[0])).toBe(false);
    if (reason === 'interrupt' || reason === 'question') {
      expect(f.bridge.agentRuntime.canContinue()).toBe(false);
      await f.triggerA2ui({ name: 'confirm', surfaceId: 'status' });
      expect(f.requests).toHaveLength(1);
    }
  } finally { await f.close(); }
});

it('commits only the final visible card and retains it if a replacement run fails', async () => {
  const f = await fixture(undefined, (_input, index) => index === 1
    ? [activityCard('first'), activityCard('second')]
    : index === 2 ? [activityCard('failed'), { type: 'RUN_ERROR', message: 'incomplete' }] : []);
  try {
    await f.send('Show card');
    const [original] = cardArtifacts(f.native);
    expect(f.bridge.toolResults?.isLiveArtifact(original)).toBe(true);
    await f.action({ name: 'second', surfaceId: 'status' });
    const cards = cardArtifacts(f.native);
    expect(cards).toHaveLength(2);
    expect(f.bridge.toolResults?.isLiveArtifact(original)).toBe(true);
    expect(f.bridge.toolResults?.isLiveArtifact(cards[1])).toBe(false);
    await f.action({ name: 'second', surfaceId: 'status' });
    expect(f.bridge.toolResults?.isLiveArtifact(original)).toBe(false);
  } finally { await f.close(); }
});
