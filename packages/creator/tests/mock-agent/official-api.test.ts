import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import type { RunAgentInput } from "@ag-ui/core";
import { EventSchemas } from "@ag-ui/core/schemas";
import { createServer as createViteServer } from "vite";
import * as api from "../../src/mock-agent/index.js";

const input: RunAgentInput = { threadId: "official-thread", runId: "official-run", messages: [], tools: [], context: [], state: {}, forwardedProps: {} };

describe("public Mock API boundary", () => {
  it("streams two experts' reasoning and answers with distinct identities in a single run", async () => {
    vi.useFakeTimers();
    const events = api.runOfficialMockScenario(input, "message-speaker");
    try {
      expect((await events.next()).value).toMatchObject({ type: "RUN_STARTED" });
      const start = (await events.next()).value;
      expect(start).toMatchObject({ type: "CUSTOM", metadata: {
        speaker: { id: "frontend-expert", name: "专家1 · 前端开发", avatarUrl: expect.stringMatching(/^data:image\/svg\+xml,/) },
      } });
      expect((await events.next()).value).toMatchObject({ type: "REASONING_START" });
      const remaining = (async () => {
        const result = [];
        for await (const event of events) result.push(event);
        return result;
      })();
      await vi.runAllTimersAsync();
      const result = await remaining;
      const reasoningContent = result.findIndex(event => event.type === "REASONING_MESSAGE_CONTENT");
      const reasoningEnd = result.findIndex(event => event.type === "REASONING_END");
      const answer = result.findIndex(event => event.type === "TEXT_MESSAGE_CONTENT");
      const firstStart = result.findIndex(event => event.type === "TEXT_MESSAGE_START");
      expect(reasoningContent).toBeGreaterThanOrEqual(0);
      expect(reasoningEnd).toBeGreaterThan(reasoningContent);
      expect(answer).toBeGreaterThan(reasoningEnd);
      expect(firstStart).toBeGreaterThan(reasoningEnd);
      const textStart = result.find(event => event.type === "TEXT_MESSAGE_START");
      expect(result[answer]).toMatchObject({ messageId: textStart?.messageId });
      expect(textStart).not.toHaveProperty('metadata');
      const secondIdentity = result.findIndex(event => event.type === "CUSTOM" && event.name === "speaker-selected");
      const firstEnd = result.findIndex(event => event.type === "TEXT_MESSAGE_END");
      expect(secondIdentity).toBeGreaterThan(firstEnd);
      expect(result[secondIdentity]).toMatchObject({ metadata: { speaker: {
        id: "design-expert", name: "专家2 · 界面设计", avatarUrl: expect.stringMatching(/^data:image\/svg\+xml,/),
      } } });
      const firstMetadata: unknown = start?.metadata;
      const secondMetadata: unknown = result[secondIdentity]?.metadata;
      expect(secondMetadata).not.toEqual(firstMetadata);
      const secondStart = result.findIndex((event, index) => index > secondIdentity && event.type === "TEXT_MESSAGE_START");
      const secondReasoning = result.findIndex((event, index) => index > secondIdentity && event.type === "REASONING_MESSAGE_CONTENT");
      const secondReasoningEnd = result.findIndex((event, index) => index > secondReasoning && event.type === "REASONING_END");
      const secondAnswer = result.findIndex((event, index) => index > secondStart && event.type === "TEXT_MESSAGE_CONTENT");
      expect(secondReasoning).toBeGreaterThan(secondIdentity);
      expect(secondReasoningEnd).toBeGreaterThan(secondReasoning);
      expect(secondStart).toBeGreaterThan(secondReasoningEnd);
      expect(secondAnswer).toBeGreaterThan(secondStart);
      const textStarts = result.filter(event => event.type === "TEXT_MESSAGE_START");
      expect(textStarts).toHaveLength(2);
      expect(new Set(textStarts.map(event => event.messageId)).size).toBe(2);
      for (const [index, message] of textStarts.entries()) {
        const body = result.filter(event => event.type === "TEXT_MESSAGE_CONTENT" && event.messageId === message.messageId)
          .map(event => event.type === "TEXT_MESSAGE_CONTENT" ? event.delta : '').join('');
        expect(body).toContain(`我是专家${index + 1}`);
        expect(message).not.toHaveProperty('metadata');
      }
      expect(result.some(event => event.type === "RUN_STARTED")).toBe(false);
      expect(result.filter(event => event.type === "RUN_FINISHED")).toHaveLength(1);
      expect(result.at(-1)?.type).toBe("RUN_FINISHED");
    } finally {
      await events.return(undefined);
      vi.useRealTimers();
    }
  });

  it("exports only official Mock and JSONL playback APIs", () => {
    expect(Object.keys(api).sort()).toEqual([
      "listOfficialMockScenarios", "runOfficialMockScenario", "createMockAgentHttpHandler", "createMockAgentVitePlugin",
      "createMockConversationApiVitePlugin", "parseMockRecording", "validateMockRecording", "runMockRecording",
      "MAX_MOCK_RECORDING_BYTES", "MAX_MOCK_RECORDING_EVENTS",
    ].sort());
    const catalog = api.listOfficialMockScenarios();
    expect(catalog.some(item => item.id === "simple-chat")).toBe(true);
    expect(catalog.some(item => item.id === "resumable-long-run" || item.id === "resumable-agent-plan")).toBe(false);
    expect(catalog.every(item => !("steps" in item) && !("prepareRun" in item))).toBe(true);
    catalog[0]!.title = "consumer mutation";
    expect(api.listOfficialMockScenarios()[0]!.title).not.toBe("consumer mutation");
  });

  it("rejects removed injection options and unknown official IDs", () => {
    for (const option of ["scenarios", "registry", "resolveRun", "durableStore"]) {
      const options = { [option]: [] };
      expect(() => api.createMockAgentHttpHandler(options)).toThrow("Unsupported official Mock option");
      expect(() => api.createMockAgentVitePlugin(options)).toThrow("Unsupported official Mock option");
    }
    expect(() => api.runOfficialMockScenario(input, "custom-user-scenario")).toThrow();
    expect(() => api.runOfficialMockScenario(input, "quote-reply")).toThrow();
    for (const id of ["resumable-long-run", "resumable-agent-plan"]) {
      expect(() => api.runOfficialMockScenario(input, id)).toThrow();
      expect(() => api.createMockAgentVitePlugin({ defaultScenarioId: id })).toThrow();
    }
    // @ts-expect-error custom scenario definitions are not part of the public API
    expect(() => api.runOfficialMockScenario(input, { id: "custom", steps: [] })).toThrow();
    // @ts-expect-error registries cannot be supplied by consumers
    expect(() => api.createMockAgentHttpHandler({ registry: {} })).toThrow();
  });

  it("serves official scenes through the Vite development integration", async () => {
    const plugin = api.createMockAgentVitePlugin({ endpoint: "/agent", defaultScenarioId: "simple-chat" });
    expect(plugin.apply).toBe("serve");
    const server = await createViteServer({ configFile: false, plugins: [plugin],
      server: { host: "127.0.0.1", port: 0, watch: null, ws: false },
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (!address || typeof address === "string") throw new Error("Missing Vite address");
      const response = await fetch(`http://127.0.0.1:${address.port}/agent?speed=0`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('"TEXT_MESSAGE_CONTENT"');
    } finally { await server.close(); }
  });

  it("runs the official HTTP endpoint and rejects unknown scene requests", async () => {
    const handler = api.createMockAgentHttpHandler({ defaultScenarioId: "simple-chat" });
    const server = createServer((request, response) => { void handler(request, response); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address");
      const url = `http://127.0.0.1:${address.port}/agent`;
      const catalog = await (await fetch(`${url}/scenarios`)).json();
      expect(catalog.scenarios.some((item: { id: string }) => item.id === "simple-chat")).toBe(true);
      const response = await fetch(`${url}?speed=0`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const body = await response.text();
      expect(body).toContain('"RUN_STARTED"');
      expect(body).toContain('"TEXT_MESSAGE_CONTENT"');
      expect(body).toContain('"RUN_FINISHED"');
      for (const scene of api.listOfficialMockScenarios()) {
        const result = await fetch(`${url}?speed=0&scenario=${scene.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, threadId: `scene-${scene.id}` }) });
        const events = (await result.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => EventSchemas.parse(JSON.parse(line.slice(6))));
        expect(events[0]?.type, scene.id).toBe("RUN_STARTED");
        expect(["RUN_FINISHED", "RUN_ERROR"], scene.id).toContain(events.at(-1)?.type);
        if (scene.id === "context-retrieval") {
          expect(events.at(-1)?.type).toBe("RUN_FINISHED");
          expect(events.filter(event => event.type === "CUSTOM").map(event => event.value)).toEqual([null, expect.any(Object), null]);
        }
      }
      const unknown = await fetch(`${url}?scenario=custom`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      expect(unknown.status).toBe(404);
      for (const id of ["resumable-long-run", "resumable-agent-plan"]) {
        const hidden = await fetch(`${url}?scenario=${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
        expect(hidden.status).toBe(404);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("executes official IDs directly and exposes JSONL playback independently", async () => {
    const official = [];
    for await (const event of api.runOfficialMockScenario(input, "simple-chat", { timingScale: 0 })) official.push(event);
    expect(official.at(-1)?.type).toBe("RUN_FINISHED");
    const jsonl = official.map(event => JSON.stringify({ atMs: 0, event })).join("\n");
    const recording = api.parseMockRecording(jsonl, { id: "local-test" });
    const replay = [];
    for await (const event of api.runMockRecording(input, recording, { timingScale: 0 })) replay.push(event);
    expect(replay.map(event => event.type)).toEqual(official.map(event => event.type));
  });

  it.each(["approval-legacy", "approval-resume"].flatMap(scenario =>
    ["approve", "reject"].map(decision => ({ scenario, decision }))))(
    "serves $scenario and continues after $decision through its documented transport", async ({ scenario, decision }) => {
    const handler = api.createMockAgentHttpHandler({ defaultScenarioId: scenario });
    const server = createServer((request, response) => { void handler(request, response); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing address");
      const url = `http://127.0.0.1:${address.port}/agent?speed=0&scenario=${scenario}`;
      const send = async (body: RunAgentInput) => {
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        expect(response.status).toBe(200);
        return (await response.text()).split("\n").filter(line => line.startsWith("data: "))
          .map(line => EventSchemas.parse(JSON.parse(line.slice(6))));
      };
      const initial = await send(input);
      expect(initial.find(event => event.type === "TOOL_CALL_START")).toMatchObject({ toolCallName: "confirm_take_leave_policy" });
      const finish = initial.find(event => event.type === "RUN_FINISHED");
      if (finish?.type !== "RUN_FINISHED") throw new Error("Missing finish");
      if (scenario === "approval-legacy") {
        const custom = initial.find(event => event.type === "CUSTOM" && event.name === "ON_INTERRUPT");
        if (custom?.type !== "CUSTOM") throw new Error("Missing legacy approval");
        expect(typeof custom.value).toBe("object");
        expect(custom.value).toMatchObject({
          action_requests: [{ name: "confirm_take_leave_policy", args: { user: "杨康", leave_policy: "年假" } }],
          review_configs: [{ action_name: "confirm_take_leave_policy", allowed_decisions: ["approve", "edit", "reject", "respond"] }],
        });
        expect(finish.outcome).toBeUndefined();
      } else {
        expect(initial.some(event => event.type === "CUSTOM" && event.name === "ON_INTERRUPT")).toBe(false);
        expect(finish.outcome).toMatchObject({ type: "interrupt", interrupts: [{ id: "approval-resume-1", reason: "langgraph:interrupt",
          metadata: { langgraph: { raw: { action_requests: [{ name: "confirm_take_leave_policy" }] }, ns: null, resumable: null, when: null } },
        }] });
        if (finish.outcome?.type !== "interrupt") throw new Error("Missing native interrupt");
        expect(finish.outcome.interrupts[0]).not.toHaveProperty("toolCallId");
        expect(finish.outcome.interrupts[0]).not.toHaveProperty("responseSchema");
      }

      expect((await send({ ...input, runId: "without-answer" })).at(-1)).toMatchObject({ type: "RUN_ERROR", code: "MOCK_INTERRUPT_PENDING" });
      const command = { decisions: [{ type: decision }] };
      const next: RunAgentInput = { ...input, runId: "approved-run", ...(scenario === "approval-legacy"
        ? { forwardedProps: { command } }
        : { resume: [{ interruptId: "approval-resume-1", status: "resolved", payload: command }] }) };
      const invalid: RunAgentInput = { ...input, runId: "old-boolean-answer", ...(scenario === "approval-legacy"
        ? { forwardedProps: { command: { approved: true } } }
        : { resume: [{ interruptId: "approval-resume-1", status: "resolved", payload: { approved: true } }] }) };
      expect((await send(invalid)).at(-1)?.type).toBe("RUN_ERROR");
      const continued = await send(next);
      const result = continued.find(event => event.type === "TOOL_CALL_RESULT");
      if (result?.type !== "TOOL_CALL_RESULT") throw new Error("Missing approved tool result");
      expect(JSON.parse(result.content as string).confirmed).toBe(decision === "approve");
      expect(continued.at(-1)).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } });
      expect((await send({ ...next, runId: "duplicate-answer" })).at(-1)).toMatchObject({ type: "RUN_ERROR", code: "MOCK_INTERRUPT_NOT_FOUND" });
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});

it('publishes A2UI demos through the official plugin resource and replays their native actions', async () => {
  const catalog = api.listOfficialMockScenarios();
  for (const id of ['a2ui-form-controls', 'a2ui-interactive-order']) {
    expect(catalog.find(scenario => scenario.id === id)).toMatchObject({ resources: ['a2ui'], capabilities: ['a2ui'] });
    const events = [];
    for await (const event of api.runOfficialMockScenario(input, id, { timingScale: 0 })) events.push(event);
    expect(events.some(event => event.type === 'ACTIVITY_SNAPSHOT' && event.activityType === 'a2ui-surface')).toBe(true);
    for (const event of events) expect(EventSchemas.safeParse(event).success).toBe(true);
  }
  for (const name of ['confirm_order', 'cancel_order']) {
    const events = [];
    for await (const event of api.runOfficialMockScenario({ ...input, forwardedProps: {
      a2uiAction: { userAction: { name, surfaceId: 'order', sourceComponentId: 'confirm' } },
    } }, 'a2ui-interactive-order', { timingScale: 0 })) events.push(event);
    expect(JSON.stringify(events)).toContain(name === 'confirm_order' ? '订单已确认' : '订单已取消');
  }
});

it('returns a summary and the exact action context in separate A2UI receipt tabs', async () => {
  const context = { preferences: {
    name: '输入的新姓名', tripType: 'personal', destination: 'seoul', departure: '2027-01-18', transfer: false,
  } };
  const events = [];
  for await (const event of api.runOfficialMockScenario({ ...input, forwardedProps: {
    a2uiAction: { userAction: { name: 'save_trip', surfaceId: 'trip', sourceComponentId: 'save', context } },
  } }, 'a2ui-form-controls', { timingScale: 0 })) {
    events.push(event);
  }
  expect(events.some(event => event.type === 'TEXT_MESSAGE_CONTENT')).toBe(false);
  expect(events.find(event => event.type === 'ACTIVITY_SNAPSHOT')).toMatchObject({
    activityType: 'a2ui-surface',
    content: { a2ui_operations: [
      { createSurface: { surfaceId: 'trip-receipt' } },
      { updateComponents: { components: expect.arrayContaining([
        { id: 'receipt-tabs', component: 'Tabs', tabs: [
          { title: '保存摘要', child: 'summary' },
          { title: '查看原始提交数据', child: 'raw' },
        ] },
      ]) } },
      { updateDataModel: { contents: {
        summary: '**个人出行 · 首尔**\n\n2027-01-18 出发 · 未选机场接送\n\n出行人：输入的新姓名',
        raw: ['```json', JSON.stringify(context, null, 2), '```'].join('\n'),
      } } },
    ] },
  });
});
