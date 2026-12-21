// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AssistantRuntimeProvider, useLocalRuntime, type AssistantRuntime, type ThreadMessage } from "@assistant-ui/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationThread, ConversationToolTimeline, ConversationTaskGroup } from "../src/public.js";
import { AgentUILocaleProvider } from "../src/locale.js";
const ToolTimelineView = () => <ConversationToolTimeline />;
const roots: Root[] = [];
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: () => undefined });
type Content = Extract<ThreadMessage, { role: "assistant" }>["content"];
function message(content: Content, status: Extract<ThreadMessage, { role: "assistant" }>["status"] = { type: "complete", reason: "stop" }): ThreadMessage {
  return { id: "assistant-1", role: "assistant", content, status, createdAt: new Date(0), metadata: { unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [], custom: {} } };
}
const tool = (id: string, extra = {}) => ({ type: "tool-call" as const, toolCallId: id, toolName: "read_file", args: {}, argsText: "{}", result: { ok: true }, ...extra });
const EmptyScopedTransientMessages = () => <div data-testid="empty-transient-plugin-boundary" />;
async function mount(content: Content, enabled = true, tasks = false, status?: Extract<ThreadMessage, { role: "assistant" }>["status"], locale: "en-US" | "zh-CN" = "en-US") {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container); roots.push(root);
  let runtime!: AssistantRuntime;
  function Host() {
    const current = useLocalRuntime({ run: async () => ({ content: [] }) }, { initialMessages: [message(content, status)] });
    useEffect(() => { runtime = current; }, [current]);
    return <AgentUILocaleProvider locale={locale}><AssistantRuntimeProvider runtime={current}>
      <ConversationThread components={{ TransientMessages: EmptyScopedTransientMessages, ...(enabled ? { ToolTimeline: ToolTimelineView } : {}), ...(tasks ? { TaskGroup: ConversationTaskGroup } : {}) }} />
    </AssistantRuntimeProvider></AgentUILocaleProvider>;
  }
  await act(async () => root.render(<Host />));
  return { container, runtime };
}
afterEach(async () => { await act(async () => roots.splice(0).forEach(root => root.unmount())); document.body.replaceChildren(); });
describe("official message ToolTimeline composition", () => {
  it("does not mount empty scoped transient boundaries between transcript messages", async () => {
    const { container } = await mount([tool("a")]);
    const group = container.querySelector('[data-slot="aui_message-group"]')!;
    expect(group.querySelector('[data-testid="empty-transient-plugin-boundary"]')).toBeNull();
    expect(group.children).toHaveLength(1);
  });
  it("T02 renders a single collapsed summary with three same-name tool calls", async () => {
    const { container } = await mount([tool("a"), tool("b"), tool("c")]);
    expect(container.querySelectorAll('[data-slot="tool-timeline"]')).toHaveLength(1);
    expect(container.textContent).toContain("Executed 3 steps");
    expect(container.querySelector('[data-slot="tool-fallback-root"]')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="tool-timeline"] button')!.click());
    expect(container.textContent).toContain("Read");
    expect(container.textContent).not.toContain("Original tool details");
    expect(container.querySelector('[data-slot="agent-ui-tool-timeline-details"]')).toBeNull();
    expect(container.querySelector('[data-slot="tool-fallback-root"]')).toBeNull();
  });
  it.each(["en-US", "zh-CN"] as const)("shows upstream-style actions, concrete targets and real stats in %s", async locale => {
    const { container } = await mount([
      tool("read", { args: { path: "C:\\工程\\thread.tsx" } }),
      tool("run", { toolName: "run_command", args: { command: "pnpm vitest" } }),
      tool("edit", { toolName: "edit_file", args: { path: "composer.tsx" }, result: { file: "composer.tsx", added: 14, removed: 3 } }),
    ], true, false, undefined, locale);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="tool-timeline"] button')!.click());
    const timeline = container.querySelector('[data-slot="tool-timeline"]')!;
    expect(timeline.textContent).toContain("C:\\工程\\thread.tsx");
    expect(timeline.textContent).toContain("pnpm vitest");
    expect(timeline.textContent).toContain("composer.tsx");
    expect(timeline.textContent).toContain("+14");
    expect(timeline.textContent).toContain("−3");
    for (const action of locale === "en-US" ? ["Read", "Ran", "Edited"] : ["读取", "执行", "编辑"]) expect(timeline.textContent).toContain(action);
    expect(timeline.textContent).not.toMatch(/Original tool details|原始工具详情|Completed|已完成/);
    expect(container.querySelector('[data-slot="tool-fallback-root"]')).toBeNull();
  });
  it("T03 preserves the open timeline across streaming append and text interleave", async () => {
    const { container, runtime } = await mount([tool("a"), { type: "text", text: "between" }, tool("b")]);
    const node = container.querySelector('[data-slot="tool-timeline"]');
    await act(async () => node!.querySelector<HTMLButtonElement>('button')!.click());
    await act(async () => runtime.thread.reset([message([tool("a"), { type: "text", text: "between" }, tool("b"), tool("c")])]));
    expect(container.querySelectorAll('[data-slot="tool-timeline"]')).toHaveLength(1);
    expect(container.querySelector('[data-slot="tool-timeline"]')).toBe(node);
    expect(node!.querySelector('button')!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("between");
    expect(container.textContent).toContain("Executed 3 steps");
  });
  it("T04 keeps failed raw detail visible even with summary collapsed", async () => {
    const { container } = await mount([tool("error", { result: { error: "failed" }, isError: true })]);
    expect(container.querySelector('[data-slot="tool-timeline"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="tool-fallback-root"]')).not.toBeNull();
  });
  it("T01/T15 leaves plain text unchanged and restores ToolGroup without Timeline", async () => {
    const plain = await mount([{ type: "text", text: "answer" }]);
    expect(plain.container.querySelector('[data-slot="tool-timeline"]')).toBeNull();
    const disabled = await mount([tool("a")], false);
    expect(disabled.container.querySelector('[data-slot="tool-group-root"]')).not.toBeNull();
    expect(disabled.container.querySelector('[data-slot="tool-timeline"]')).toBeNull();
  });
});

const nestedTask = (extra = {}) => tool("parent-task", {
  toolName: "delegate_specialist", args: { task: "Inspect runtime" },
  messages: [{ ...message([{ type: "reasoning", text: "Subagent reasoning" }, { type: "text", text: "Partial subagent work" }]), id: "worker" }],
  ...extra,
});
const user = (id: string): ThreadMessage => ({
  id, role: "user", content: [{ type: "text", text: "Inspect runtime" }],
  attachments: [], createdAt: new Date(0), metadata: { custom: {} },
});

describe("Subagent presentation with ToolTimeline", () => {
  it("never shows a missing history result while a Deep Agents task streams or finishes", async () => {
    const call = { ...tool("task-live"), toolName: "task", args: { subagent_type: "researcher" }, result: undefined };
    const { container, runtime } = await mount([call], true, true, { type: "running" });
    expect(container.querySelector('[data-state="missing-result"], [data-slot="tool-missing-result"]')).toBeNull();
    const running = { ...call, messages: [message([{ type: "text", text: "Partial research" }])] };
    await act(async () => runtime.thread.reset([message([running], { type: "running" })]));
    expect(container.querySelector('[data-slot="task-card"]')?.getAttribute("data-state")).toBe("working");
    expect(container.querySelector('[data-slot="task-card-result"]')).toBeNull();
    await act(async () => runtime.thread.reset([message([{ ...running, result: "Research finished" }])]));
    const card = container.querySelector('[data-slot="task-card"]')!;
    expect(card.getAttribute("data-state")).toBe("done");
    await act(async () => card.querySelector("button")!.click());
    expect(card.querySelector('[data-slot="task-card-result"]')?.textContent).toBe("Research finished");
    expect(container.textContent).not.toContain("interrupted");
  });

  it("omits elapsed time from the task header even when timing is available", async () => {
    const { container } = await mount([nestedTask({ timing: { startedAt: 1000, completedAt: 4200 } })], true, true);
    const toggle = container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!;
    expect(toggle.textContent).toContain("Inspect runtime");
    expect(toggle.textContent).not.toContain("3.2s");
  });

  it.each(["title", "expert"] as const)("reveals the full %s on hover without expanding the task", async field => {
    const task = "对比不同地区的政策变化并整理影响范围".repeat(6);
    const expert = "InternationalPolicyResearchExpertForFinancialServices";
    const { container } = await mount([nestedTask({ args: { task, subagent_type: expert } })], true, true);
    const toggle = container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!;
    const triggers = toggle.querySelectorAll<HTMLElement>('[data-slot="tooltip-trigger"]');
    expect(triggers).toHaveLength(2);
    const trigger = triggers[field === "title" ? 0 : 1]!;
    const expected = field === "title" ? task : expert;
    expect(trigger.textContent).toBe(expected);
    expect(trigger.parentElement?.classList.contains("auto-cols-auto")).toBe(true);
    expect(trigger.classList.contains("truncate")).toBe(true);
    vi.useFakeTimers();
    try {
      await act(async () => {
        trigger.dispatchEvent(new MouseEvent("mouseenter"));
        trigger.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(expected);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["en-US", "zh-CN"] as const)("folds reasoning independently of the subagent answer in %s", async locale => {
    const { container } = await mount([nestedTask({ result: "Final answer" })], true, true, undefined, locale);
    const cardToggle = container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!;
    await act(async () => cardToggle.click());
    const reasoningToggle = container.querySelector<HTMLButtonElement>('[data-slot="reasoning-trigger"]')!;
    expect(reasoningToggle.textContent).toContain(locale === "zh-CN" ? "思考" : "Reasoning");
    expect(reasoningToggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("Partial subagent work");
    expect(container.querySelector('[data-slot="task-card-result"]')?.textContent).toContain("Final answer");
    await act(async () => reasoningToggle.click());
    expect(reasoningToggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-slot="reasoning-content"]')?.textContent).toContain("Subagent reasoning");
    await act(async () => reasoningToggle.click());
    expect(reasoningToggle.getAttribute("aria-expanded")).toBe("false");
    expect(cardToggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Partial subagent work");
    expect(container.querySelector('[data-slot="task-card-result"]')?.textContent).toContain("Final answer");
  });

  it("collapses finished reasoning while keeping the still-running task answer open", async () => {
    const reasoning = { type: "reasoning" as const, text: "Live reasoning" };
    const liveChild = { ...message([reasoning], { type: "running" }), id: "worker" };
    const { container, runtime } = await mount([nestedTask({ result: undefined, messages: [liveChild] })], true, true, { type: "running" });
    const reasoningToggle = () => container.querySelector<HTMLButtonElement>('[data-slot="reasoning-trigger"]')!;
    expect(reasoningToggle().getAttribute("aria-expanded")).toBe("true");
    const finishedChild = { ...message([reasoning, { type: "text", text: "Streaming answer" }]), id: "worker" };
    await act(async () => runtime.thread.reset([message([nestedTask({ result: undefined, messages: [finishedChild] })], { type: "running" })]));
    expect(reasoningToggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-slot="task-card"] > button')?.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Streaming answer");
  });

  it("shows live output, collapses on completion, and lets the user reopen the full result", async () => {
    const { container, runtime } = await mount([nestedTask({ result: undefined })], true, true, { type: "running" });
    const toggle = () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-slot="task-card-transcript"]')).not.toBeNull();
    await act(async () => runtime.thread.reset([message([nestedTask({ result: "Final subagent answer" })])]));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[data-slot="task-card-transcript"]')).toBeNull();
    expect(container.querySelector('[data-slot="task-card-result"]')).toBeNull();
    await act(async () => toggle().click());
    expect(container.querySelector('[data-slot="task-card-transcript"]')?.textContent).toContain("Partial subagent work");
    expect(container.querySelector('[data-slot="task-card-result"]')?.textContent).toContain("Final subagent answer");
    await act(async () => runtime.thread.reset([message([nestedTask({ result: "Final subagent answer" }), { type: "text", text: "Parent continues" }])]));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("respects manual collapse during streaming and collapses an open card when cancelled", async () => {
    const { container, runtime } = await mount([nestedTask({ result: undefined })], true, true, { type: "running" });
    const toggle = () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!;
    await act(async () => toggle().click());
    await act(async () => runtime.thread.reset([message([nestedTask({ result: undefined }), { type: "text", text: "Still running" }], { type: "running" })]));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await act(async () => toggle().click());
    await act(async () => runtime.thread.reset([message([nestedTask({ result: undefined })], { type: "incomplete", reason: "cancelled" })]));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    await act(async () => toggle().click());
    expect(container.querySelector('[data-slot="task-card-transcript"]')?.textContent).toContain("Partial subagent work");
  });

  it("collapses live output when completion also settles the parent message ID", async () => {
    const { container, runtime } = await mount([nestedTask({ result: undefined })], true, true, { type: "running" });
    await act(async () => runtime.thread.reset([{ ...message([nestedTask()]), id: "settled-answer" }]));
    expect(container.querySelector('[data-slot="task-card"] > button')?.getAttribute("aria-expanded")).toBe("false");
  });

  it.each(["cancelled", "error"] as const)("retains a %s parent task and its transcript", async reason => {
    const { container } = await mount([nestedTask({ result: undefined })], true, true,
      { type: "incomplete", reason, ...(reason === "error" ? { error: "Parent failed" } : {}) });
    const card = container.querySelector('[data-slot="task-card"]');
    expect(card?.getAttribute("data-state")).toBe(reason === "cancelled" ? "cancelled" : "failed");
    expect(card?.querySelector('[data-slot="task-card-summary"]') !== null).toBe(reason === "error");
    await act(async () => card!.querySelector<HTMLButtonElement>('button')!.click());
    expect(container.querySelector('[data-slot="task-card-transcript"]')?.textContent).toContain("Partial subagent work");
    expect(container.querySelector('[data-slot="tool-fallback-root"]')).toBeNull();
  });

  it.each(["en-US", "zh-CN"] as const)("keeps a child failure visible after automatic collapse in %s", async locale => {
    const content = [{ type: "text" as const, text: "Partial subagent work" }];
    const runningChild = { ...message(content, { type: "running" }), id: "worker" };
    const { container, runtime } = await mount([nestedTask({ result: undefined, messages: [runningChild] })], true, true, { type: "running" }, locale);
    const failure = "The connection ended before the answer finished.";
    const failedChild = { ...message(content, { type: "incomplete", reason: "error", error: failure }), id: "worker" };
    await act(async () => runtime.thread.reset([message([nestedTask({ messages: [failedChild] })])]));
    const card = container.querySelector('[data-slot="task-card"]')!;
    const toggle = card.querySelector<HTMLButtonElement>('button')!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(card.getAttribute("data-state")).toBe("failed");
    expect(card.querySelector('[data-slot="task-card-summary"]')?.textContent).toContain(locale === "zh-CN" ? "子任务失败，展开查看详情" : "Subagent failed. Expand for details.");
    expect(card.querySelector('[data-slot="task-card-transcript"]')).toBeNull();
    expect(card.textContent).not.toContain(failure);
    await act(async () => toggle.click());
    expect(card.querySelector('[data-slot="task-card-transcript"]')?.textContent).toContain(failure);
    expect(card.querySelector('[data-slot="task-card-summary"]')).toBeNull();
  });

  it("keeps a parent running while showing its child failure outside collapsed details", async () => {
    const failedChild = { ...message([], { type: "incomplete", reason: "error", error: "Child failed" }), id: "worker" };
    const { container } = await mount([nestedTask({ result: undefined, messages: [failedChild] })], true, true, { type: "running" });
    const card = container.querySelector('[data-slot="task-card"]')!;
    await act(async () => card.querySelector<HTMLButtonElement>('button')!.click());
    expect(card.getAttribute("data-state")).toBe("working");
    expect(card.querySelector('[data-slot="task-card-summary"]')?.textContent).toContain("Subagent failed");
  });

  it("includes failed children in the task group failure count", async () => {
    const failedChild = { ...message([], { type: "incomplete", reason: "error", error: "Child failed" }), id: "worker" };
    const { container } = await mount([
      nestedTask({ toolCallId: "failed-task", messages: [failedChild] }),
      nestedTask({ toolCallId: "successful-task" }),
    ], true, true);
    expect(container.querySelector('[data-slot="aui_task-group-summary"]')?.textContent).toContain("1 failed");
    expect([...container.querySelectorAll('[data-slot="task-card"]')].map(card => card.getAttribute("data-state"))).toEqual(["failed", "done"]);
  });

  it("keeps disclosure state when the assistant message receives its final ID", async () => {
    const { container, runtime } = await mount([nestedTask()], true, true);
    const card = container.querySelector('[data-slot="task-card"]');
    await act(async () => card!.querySelector<HTMLButtonElement>('button')!.click());
    await act(async () => runtime.thread.reset([{ ...message([nestedTask()]), id: "settled-message" }]));
    const settled = container.querySelector('[data-slot="task-card"]');
    expect(settled).not.toBe(card);
    expect(settled?.querySelector('button')?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector('[data-slot="task-card-transcript"]')?.textContent).toContain("Partial subagent work");
    await act(async () => settled!.querySelector<HTMLButtonElement>('button')!.click());
    await act(async () => runtime.thread.reset([{ ...message([nestedTask()]), id: "another-message-id" }]));
    expect(container.querySelector('[data-slot="task-card"] button')?.getAttribute("aria-expanded")).toBe("false");
  });

  it("isolates reused tool IDs across user requests and regenerated messages", async () => {
    const { container, runtime } = await mount([nestedTask()], true, true);
    const first = message([nestedTask()]);
    await act(async () => runtime.thread.reset([user("request-a"), first]));
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] button')!.click());
    await act(async () => runtime.thread.reset([user("request-a"), first, user("request-b"), { ...first, id: "second-answer" }]));
    const buttons = container.querySelectorAll('[data-slot="task-card"] > button');
    expect([...buttons].map(button => button.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    await act(async () => runtime.thread.reset([user("request-a"), { ...first, id: "regenerated-answer", createdAt: new Date(1000) }]));
    expect(container.querySelector('[data-slot="task-card"] button')?.getAttribute("aria-expanded")).toBe("false");
  });

  it("clears disclosure on thread switch and when the thread is emptied", async () => {
    const { container, runtime } = await mount([nestedTask()], true, true);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] button')!.click());
    await act(async () => { await runtime.threads.mainItem.initialize(); });
    const previousThread = runtime.threads.getState().mainThreadId;
    await act(async () => { await runtime.threads.switchToNewThread(); });
    expect(runtime.threads.getState().mainThreadId).not.toBe(previousThread);
    await act(async () => { runtime.thread.reset([message([nestedTask()])]); });
    expect(container.querySelector('[data-slot="task-card"] button')?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] button')!.click());
    await act(async () => runtime.thread.reset([]));
    await act(async () => runtime.thread.reset([message([nestedTask()])]));
    expect(container.querySelector('[data-slot="task-card"] button')?.getAttribute("aria-expanded")).toBe("false");
  });

  it("isolates child task disclosures between sibling Subagent messages", async () => {
    const child = { ...message([nestedTask()]), id: "child-a" };
    const { container } = await mount([nestedTask({ messages: [child, { ...child, id: "child-b" }] })], true, true);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="task-card"] > button')!.click());
    const cards = container.querySelectorAll('[data-slot="task-card"]');
    expect(cards).toHaveLength(3);
    await act(async () => cards[1]!.querySelector<HTMLButtonElement>('button')!.click());
    expect(cards[1]!.querySelector('button')?.getAttribute("aria-expanded")).toBe("true");
    expect(cards[2]!.querySelector('button')?.getAttribute("aria-expanded")).toBe("false");
  });
});
