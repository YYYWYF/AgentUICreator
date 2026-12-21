// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ComposerPrimitive } from "@assistant-ui/react";
import { expect, it, vi } from "vitest";
import { ConversationRuntimeProvider } from "../../runtime/src/ConversationRuntimeProvider.js";
import {
  AgentUILocaleProvider, ConversationThread, ConversationTaskGroup,
  ConversationCanonicalToolGroup, ConversationToolResult, ConversationToolTimeline, toConversationMessagePartGroup,
} from "../src/public.js";
import { createEmptyConversationDataSource, type ConversationDataSource } from "../src/plugins/conversation-service/adapters/presentation/data-source.js";
import { createConversationService } from "../src/plugins/conversation-service/adapters/presentation/service.js";
import { createConversationServiceThreadBinding } from "../src/plugins/conversation-service/adapters/presentation/thread-binding.js";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: () => undefined });

const user = { id: "user", type: "human", content: "Question" };
const task = { id: "call", name: "task", args: { subagent_type: "[专家]查询助手", description: "private context" } };
const lookup = { id: "lookup", name: "search", args: { query: "private query" } };
const assistant = {
  id: "assistant", type: "ai", tool_calls: [task],
  content: [{ type: "reasoning", reasoning: "Reasoning" }, { type: "text", text: "" }],
};

function fixture(messages: readonly unknown[], stream?: ConversationDataSource["stream"]) {
  const service = createConversationService({ dataSource: {
    ...createEmptyConversationDataSource(),
    ...(stream && { stream }),
    get: async id => ({ id, title: "Saved", status: stream ? "running" : "idle", history: { format: "langchain", messages } }),
  } });
  const binding = createConversationServiceThreadBinding("saved");
  const detach = binding.attachConversationService(service);
  return { binding, dispose() { detach(); service.dispose(); } };
}

it.each([
  { locale: "zh-CN", call: task, timeline: false },
  { locale: "en-US", call: task, timeline: true },
  { locale: "en-US", call: lookup, timeline: true },
] as const)("renders a read-only $call.name history card in $locale", async ({ locale, call, timeline }) => {
  const zh = locale === "zh-CN";
  const { binding, dispose } = fixture([user, { ...assistant, tool_calls: [call] }]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const fetch = vi.fn(async () => { throw new Error("History must not start a run"); });
  try {
    await act(async () => root.render(
      <AgentUILocaleProvider locale={locale}>
        <ConversationRuntimeProvider endpoint="https://example.test/agent" threadBinding={binding} fetch={fetch}>
          <ConversationThread components={{
            TaskGroup: ConversationTaskGroup,
            ToolGroup: ({ group, children }) => (
              <ConversationCanonicalToolGroup group={toConversationMessagePartGroup(group)}>
                {children}
              </ConversationCanonicalToolGroup>
            ),
            ToolFallback: ConversationToolResult,
            ...(timeline && { ToolTimeline: () => <ConversationToolTimeline /> }),
          }} />
          <ComposerPrimitive.Root><ComposerPrimitive.Input /></ComposerPrimitive.Root>
        </ConversationRuntimeProvider>
      </AgentUILocaleProvider>,
    ));
    expect(container.textContent).toContain("Question");
    expect(container.textContent).not.toMatch(/private|允许|拒绝|Allow|Deny|等待工具操作|Waiting on tool/);
    expect(container.querySelector('[data-slot="tool-fallback-trigger"], [data-slot="agent-ui-message-error"]')).toBeNull();
    const group = container.querySelector('[data-slot="tool-group-trigger"]');
    if (call === task) {
      const card = container.querySelector('[data-slot="task-card"]');
      expect(card?.getAttribute("data-state")).toBe("missing-result");
      expect(card?.textContent).toContain(task.args.subagent_type);
      expect(card?.querySelector('[data-slot="task-card-result"]')?.textContent).toBe(
        zh ? "未获取到执行结果，任务可能已中断。" : "No result was received. The task may have been interrupted.",
      );
      expect(group).toBeNull();
      expect(card?.querySelector("button")?.disabled).toBe(true);
      expect(container.querySelector('[data-slot="tool-timeline"], [data-slot="tool-missing-result"], [data-slot="task-card-actions"], [data-slot="task-card-summary"]')).toBeNull();
    } else {
      const card = container.querySelector('[data-slot="tool-missing-result"]');
      expect(card?.textContent).toContain(lookup.name);
      expect(card?.textContent).toContain("No result received");
      expect(group?.getAttribute("aria-expanded")).toBe("true");
    }
    expect(container.querySelector("textarea")?.disabled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    dispose();
  }
});

it("keeps completed calls and original arguments when another call has no result", async () => {
  const { binding, dispose } = fixture([
    user, { ...assistant, tool_calls: [task, lookup] },
    { type: "tool", tool_call_id: "lookup", content: "Saved answer" },
  ]);
  try {
    const { messages } = await binding.selectThread("saved");
    expect(messages[1]?.status).toEqual({ type: "incomplete", reason: "tool-calls" });
    expect(messages[1]?.content[1]).toMatchObject({ toolCallId: "call", args: task.args });
    expect(messages[1]?.content[1]).not.toHaveProperty("result");
    expect(messages[1]?.content[2]).toMatchObject({ toolCallId: "lookup", result: "Saved answer" });
  } finally { dispose(); }
});

it("keeps saved tool calls read-only when the next turn can stream", async () => {
  const stream = vi.fn<NonNullable<ConversationDataSource["stream"]>>(async () => new Response());
  const { binding, dispose } = fixture([user, assistant, { ...user, id: "next-user" }], stream);
  try {
    const loaded = await binding.selectThread("saved");
    expect(loaded.messages[1]?.status).toEqual({ type: "incomplete", reason: "tool-calls" });
    expect(stream).not.toHaveBeenCalled();
    const { signal } = new AbortController();
    await loaded.connect?.({ signal });
    expect(stream).toHaveBeenCalledExactlyOnceWith("saved", { signal });
  } finally { dispose(); }
});

it("keeps explicit interrupts actionable", async () => {
  const status = { type: "requires-action", reason: "interrupt" };
  const { binding, dispose } = fixture([user, { ...assistant, status }]);
  try {
    const { messages } = await binding.selectThread("saved");
    expect(messages[1]?.status).toMatchObject(status);
  } finally { dispose(); }
});
