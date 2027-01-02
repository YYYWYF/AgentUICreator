// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../src/ui/workspaceClient.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/ui/workspaceClient.js")>(),
  getWorkspaceState: vi.fn(async () => ({ status: "ready", workspace: { id: "workspace-1", name: "Project", displayPath: "/project" },
    project: { mode: "platform", sourceRoot: "agent-ui" }, runtime: { status: "ready" } })),
}));
vi.mock("../src/ui/CreatorPluginUpdates.js", () => ({ CreatorPluginUpdates: () => null }));
vi.mock("../src/ui/MockServicePanel.js", () => ({ MockServicePanel: () => null }));

import { CreatorWorkbench } from "../src/ui/CreatorWorkbench.js";
import { CreatorAgentClient } from "../src/agent/CreatorAgentClient.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
const question = { kind: "question", id: "question-interrupt-1", interruptId: "interrupt-1", status: "pending",
  steps: [{ id: "layout", question: "Layout?", selectionMode: "single", minSelections: 1, maxSelections: 1,
    options: [{ id: "dashboard", label: "Dashboard" }, { id: "sidebar", label: "Sidebar" }] }] };

function stream(events: Record<string, unknown>[]): Response {
  return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } });
}

async function mount(): Promise<{ root: Root; container: HTMLDivElement }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => { root.render(<CreatorWorkbench previewWorkspaceId="workspace-1">Preview</CreatorWorkbench>); });
  return { root, container };
}

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem("agent-ui-creator-conversation:workspace-1", JSON.stringify({
    threadId: "thread-1", items: [question], agentMessages: [{ id: "user-1", role: "user", content: "Design" }],
  }));
  HTMLElement.prototype.scrollTo = vi.fn();
});
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the pending thread across reload, blocks abandon actions and resumes only once", async () => {
  let complete!: (response: Response) => void;
  const fetch = vi.fn(async () => new Promise<Response>(resolve => { complete = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const first = await mount();
  expect((first.container.querySelector("#creator-request") as HTMLTextAreaElement).disabled).toBe(true);
  const newConversation = first.container.querySelector('button[title="请先回答当前问题"]') as HTMLButtonElement;
  expect(newConversation.disabled).toBe(true);
  expect(newConversation.title).toBe("请先回答当前问题");
  expect((first.container.querySelector(".creator-workspace-trigger") as HTMLButtonElement).disabled).toBe(true);
  act(() => first.root.unmount());
  roots.splice(roots.indexOf(first.root), 1);

  const { container } = await mount();
  expect(container.textContent).toContain("Layout?");
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  const submit = container.querySelector('.creator-question-card button') as HTMLButtonElement;
  await act(async () => { submit.click(); submit.click(); });
  expect(fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(body.threadId).toBe("thread-1");
  expect(body.forwardedProps.command.resume).toEqual({ interruptId: "interrupt-1", answers: { layout: ["dashboard"] } });
  expect(body.messages).toEqual([{ id: "user-1", role: "user", content: "Design" }]);
  await act(async () => complete(stream([
    { type: "RUN_STARTED", threadId: "thread-1", runId: body.runId },
    { type: "RUN_FINISHED", threadId: "thread-1", runId: body.runId },
  ])));
  expect(container.querySelectorAll(".creator-question-card input")).toHaveLength(0);
  expect(container.textContent).toContain("Dashboard");
  expect(container.textContent).not.toContain("Sidebar");
  expect((container.querySelector('button[title="清空当前对话和草稿，重新开始"]') as HTMLButtonElement).disabled).toBe(false);
});

it("sends pending-question abandon through the control route and releases the workbench", async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ status: "abandoned" }), {
    headers: { "Content-Type": "application/json" },
  }));
  vi.stubGlobal("fetch", fetch);
  const { container } = await mount();
  const abandon = [...container.querySelectorAll('.creator-question-card button')]
    .find(button => button.textContent === "放弃本次任务") as HTMLButtonElement;
  await act(async () => { abandon.click(); });
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/__creator/control");
  expect(JSON.parse(String(init.body))).toEqual({ action: "abandon", threadId: "thread-1", interruptId: "interrupt-1" });
  expect(container.textContent).toContain("已放弃本次开发任务");
  expect((container.querySelector('button[title="清空当前对话和草稿，重新开始"]') as HTMLButtonElement).disabled).toBe(false);
});

async function sendFreshRequest(container: HTMLDivElement): Promise<void> {
  const input = container.querySelector("#creator-request") as HTMLTextAreaElement;
  expect(input.disabled).toBe(false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, "Start again");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    (container.querySelector(".creator-panel-composer") as HTMLFormElement)
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it.each([false, true])("stops an active run without errors, preserves its content and accepts the next request (tool started: %s)", async toolStarted => {
  sessionStorage.clear();
  let finish!: () => void;
  let runs = 0;
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/__creator/control") {
      expect(JSON.parse(String(init.body))).toMatchObject({ action: "stop" });
      finish();
      return Response.json({ status: "stopping" });
    }
    const input = JSON.parse(String(init.body)) as { threadId: string; runId: string };
    runs++;
    if (runs > 1) return stream([
      { type: "RUN_STARTED", ...input }, { type: "RUN_FINISHED", ...input, result: { completion: "success" } },
    ]);
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      const emit = (event: Record<string, unknown>) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
      emit({ type: "RUN_STARTED", threadId: input.threadId, runId: input.runId });
      emit({ type: "STEP_STARTED", stepName: "creator.grounding" });
      emit({ type: "TEXT_MESSAGE_START", messageId: "partial", role: "assistant" });
      emit({ type: "TEXT_MESSAGE_CONTENT", messageId: "partial", delta: "已输出的内容" });
      emit({ type: "TOOL_CALL_START", toolCallId: "tool", toolCallName: "inspect_ui_project" });
      if (toolStarted) emit({ type: "TOOL_CALL_END", toolCallId: "tool" });
      finish = () => {
        emit({ type: "TEXT_MESSAGE_END", messageId: "partial" });
        if (!toolStarted) emit({ type: "TOOL_CALL_END", toolCallId: "tool" });
        emit({ type: "STEP_FINISHED", stepName: "creator.grounding", metadata: { creator: { status: "stopped" } } });
        emit({ type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId, result: { completion: "stopped",
          receipt: { files: toolStarted ? [{ path: "src/example.ts", status: "modified", diff: "saved change", truncated: false }] : [], validations: [],
            transaction: { runId: input.runId, undoable: true, reapplyable: true, changedPaths: ["src/example.ts"], conflicts: [] } },
        } });
        controller.close();
      };
    } }), { headers: { "Content-Type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", fetcher);
  const first = await mount();
  await sendFreshRequest(first.container);
  const stop = [...first.container.querySelectorAll("button")].find(button => button.textContent === "停止执行");
  expect(stop).toBeDefined();
  await act(async () => stop?.click());
  expect(first.container.textContent).not.toContain("本次任务已停止。");
  expect(first.container.textContent).toContain("已输出的内容");
  expect(first.container.querySelectorAll(".creator-panel-message--assistant")).toHaveLength(1);
  if (toolStarted) expect(first.container.textContent).toContain("撤销本次修改");
  else expect(first.container.textContent).not.toContain("修改回执");
  expect(first.container.querySelectorAll(".creator-tool-activity--stopped")).toHaveLength(1);
  expect(first.container.textContent).not.toContain("执行失败");
  const stored = JSON.parse(sessionStorage.getItem("agent-ui-creator-conversation:workspace-1") ?? "null") as {
    items: { kind: string; role?: string; status?: string; streaming?: boolean }[];
  };
  expect(stored.items.some(item => item.role === "error" || item.status === "failed" || item.streaming)).toBe(false);
  expect(stored.items.find(item => item.kind === "stage")?.status).toBe("stopped");
  expect(sessionStorage.getItem("agent-ui-creator-conversation:active-run:workspace-1")).toBeNull();
  act(() => first.root.unmount());
  roots.splice(roots.indexOf(first.root), 1);
  const reloaded = await mount();
  expect(reloaded.container.querySelectorAll(".creator-tool-activity--stopped")).toHaveLength(1);
  await sendFreshRequest(reloaded.container);
  expect(runs).toBe(2);
  const afterReload = JSON.parse(sessionStorage.getItem("agent-ui-creator-conversation:workspace-1") ?? "null") as typeof stored;
  expect(afterReload.items.find(item => item.kind === "stage")?.status).toBe("stopped");
});

it.each([
  { body: { code: "CREATOR_REQUEST_FAILED", error: "CREATOR_INTERRUPT_NOT_FOUND" }, clear: false },
  { body: { code: "CREATOR_REQUEST_FAILED", error: "CREATOR_INTERRUPT_NOT_FOUND" }, clear: true },
  { body: { code: "CREATOR_INTERRUPT_CONTEXT_INVALID" }, clear: true },
  { body: { error: "CREATOR_RUN_STOPPED" }, clear: false },
])("releases an expired abandon response and sends again ($body, clear=$clear)", async ({ body, clear }) => {
  const requests: { threadId: string; forwardedProps?: { command?: unknown }; messages: { role: string; content: string }[] }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/__creator/control") return Response.json(body, { status: 400 });
    const request = JSON.parse(String(init.body)) as { threadId: string; runId: string; messages: { role: string; content: string }[] };
    requests.push(request);
    return stream([{ type: "RUN_STARTED", threadId: request.threadId, runId: request.runId },
      { type: "RUN_FINISHED", threadId: request.threadId, runId: request.runId }]);
  }));
  const { container } = await mount();
  const abandon = [...container.querySelectorAll(".creator-question-card button")]
    .find(button => button.textContent === "放弃本次任务") as HTMLButtonElement;
  await act(async () => abandon.click());
  expect(container.textContent).toContain("执行状态已经失效");
  expect(container.querySelectorAll(".creator-question-card button")).toHaveLength(0);
  expect(container.textContent).not.toContain("CREATOR_INTERRUPT_");
  const stored = JSON.parse(sessionStorage.getItem("agent-ui-creator-conversation:workspace-1") ?? "null") as { items: { kind: string; status?: string }[] };
  expect(stored.items.find(item => item.kind === "question")?.status).toBe("stale");
  const clearButton = container.querySelector(".creator-composer-clear") as HTMLButtonElement;
  expect(clearButton.disabled).toBe(false);
  if (clear) {
    await act(async () => clearButton.click());
    expect(container.textContent).not.toContain("Layout?");
  }
  await sendFreshRequest(container);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.forwardedProps?.command).toBeUndefined();
  expect(requests[0]?.messages.at(-1)).toMatchObject({ role: "user", content: "Start again" });
  if (clear) {
    expect(requests[0]?.threadId).not.toBe("thread-1");
    expect(requests[0]?.messages).toHaveLength(1);
  }
});

it.each(["network", "server"])("keeps a question pending when abandon fails with an uncertain %s error", async failure => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    if (failure === "network") throw new Error("Network disconnected");
    return Response.json({ code: "CREATOR_REQUEST_FAILED", error: "Unexpected failure" }, { status: 500 });
  }));
  const { container } = await mount();
  const abandon = [...container.querySelectorAll(".creator-question-card button")]
    .find(button => button.textContent === "放弃本次任务") as HTMLButtonElement;
  await act(async () => abandon.click());
  expect(container.querySelector('.creator-question-card')?.getAttribute("data-status")).toBe("pending");
  expect((container.querySelector(".creator-composer-clear") as HTMLButtonElement).disabled).toBe(true);
});

it.each(["CREATOR_INTERRUPT_NOT_FOUND", "CREATOR_INTERRUPT_CONTEXT_INVALID", "CREATOR_RUN_STOPPED"])("clears a rejected resume's run record and permits sending for %s", async code => {
  vi.spyOn(CreatorAgentClient.prototype, "resumeInterrupt").mockRejectedValue(Object.assign(new Error(code), { code }));
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as { threadId: string; runId: string };
    return stream([{ type: "RUN_STARTED", threadId: request.threadId, runId: request.runId },
      { type: "RUN_FINISHED", threadId: request.threadId, runId: request.runId }]);
  });
  vi.stubGlobal("fetch", fetcher);
  const { container } = await mount();
  await act(async () => { (container.querySelector(".creator-question-card input") as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector(".creator-question-card button") as HTMLButtonElement).click(); });
  expect(container.querySelector('.creator-question-card')?.getAttribute("data-status")).toBe("stale");
  expect((container.querySelector(".creator-composer-clear") as HTMLButtonElement).disabled).toBe(false);
  await sendFreshRequest(container);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Start again");
  expect(container.textContent).not.toContain("任务连接已断开");
});

it("lets the IME confirm text before Enter sends a Creator request", async () => {
  sessionStorage.clear();
  const { container } = await mount();
  const input = container.querySelector("#creator-request") as HTMLTextAreaElement;

  const composingEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true });
  await act(async () => { input.dispatchEvent(composingEnter); });
  expect(composingEnter.defaultPrevented).toBe(false);

  const imeEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  Object.defineProperty(imeEnter, "keyCode", { value: 229 });
  await act(async () => { input.dispatchEvent(imeEnter); });
  expect(imeEnter.defaultPrevented).toBe(false);

  const sendEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(sendEnter); });
  expect(sendEnter.defaultPrevented).toBe(true);
});

it.each(["CREATOR_INTERRUPT_NOT_FOUND", "CREATOR_INTERRUPT_CONTEXT_INVALID", "CREATOR_RUN_STOPPED"])("marks a lost question stale and permits a fresh thread for %s", async code => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return stream([{ type: "RUN_STARTED", threadId: "thread-1", runId: body.runId },
      { type: "RUN_ERROR", code, message: "Expired" }]);
  }));
  const { container } = await mount();
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector('.creator-question-card button') as HTMLButtonElement).click(); });
  expect(container.textContent).toContain("执行状态已经失效");
  expect(container.querySelectorAll(".creator-question-card input")).toHaveLength(0);
  const newConversation = container.querySelector('button[title="清空当前对话和草稿，重新开始"]') as HTMLButtonElement;
  expect(newConversation.disabled).toBe(false);
  await act(async () => newConversation.click());
  expect(container.textContent).not.toContain("Layout?");
});

it("keeps the undo receipt visible when a resumed run stops after saving files", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return stream([{ type: "RUN_STARTED", threadId: "thread-1", runId: body.runId }, {
      type: "RUN_FINISHED", threadId: "thread-1", runId: body.runId, result: { completion: "stopped",
        receipt: { files: [{ path: "src/example.ts", status: "modified", diff: "saved change", truncated: false }], validations: [], transaction: { runId: body.runId, undoable: true, reapplyable: true, changedPaths: ["src/example.ts"], conflicts: [] } },
      },
    }]);
  }));
  const { container } = await mount();
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector('.creator-question-card button') as HTMLButtonElement).click(); });
  expect(container.textContent).toContain("撤销本次修改");
  expect(container.textContent).toContain("src/example.ts");
  expect(container.textContent).not.toContain("本次任务已停止。");
  expect(container.textContent).not.toContain("执行状态已经失效");
  expect(container.querySelector('.creator-question-card')?.getAttribute("data-status")).toBe("resolved");
  expect((container.querySelector('#creator-request') as HTMLTextAreaElement).disabled).toBe(false);
});

it("renders a deferred development decision receipt without a false error", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return stream([
      { type: "RUN_STARTED", threadId: "thread-1", runId: body.runId },
      { type: "RUN_FINISHED", threadId: "thread-1", runId: body.runId, result: {
        receipt: { files: [], validations: [], verification: {
          status: "decision-no-project-change", projectRevision: 0,
          auditAttempts: 0, checks: [{ id: "development-decision", status: "passed", evidence: "defer" }],
        } },
      } },
    ]);
  }));
  const { container } = await mount();
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector('.creator-question-card button') as HTMLButtonElement).click(); });

  expect(container.textContent).toContain("已按用户决定结束，项目未修改");
  expect(container.textContent).toContain("0 个文件");
  expect(container.textContent).not.toContain("无效的修改回执");
});

it("renders incomplete plugin delivery separately from successful static checks", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return stream([
      { type: "RUN_STARTED", threadId: "thread-1", runId: body.runId },
      { type: "RUN_FINISHED", threadId: "thread-1", runId: body.runId, result: {
        receipt: { files: [], validations: [], pluginDeliveries: [{
          pluginId: "checklist", projectRevision: 3,
          decision: { type: "create-plugin" }, authorization: { status: "authorized" },
          delivery: { status: "blocked", lastSuccessfulStage: "registered",
            stages: { created: true, registered: true, composed: false, verified: false },
            blockers: ["插件尚未启用并挂载到 AppUIModel"], instanceIds: [] },
          verification: { static: "pass", runtime: "not-passed" },
        }] },
      } },
    ]);
  }));
  const { container } = await mount();
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector('.creator-question-card button') as HTMLButtonElement).click(); });
  expect(container.textContent).toContain("交付阻塞");
  expect(container.textContent).toContain("插件尚未启用并挂载到 AppUIModel");
  expect(container.textContent).toContain("静态检查：通过");
  expect(container.textContent).not.toContain("交付完成");
});

it("accepts a statically verified plugin receipt without calling it Runtime complete", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return stream([
      { type: "RUN_STARTED", threadId: "thread-1", runId: body.runId },
      { type: "RUN_FINISHED", threadId: "thread-1", runId: body.runId, result: {
        receipt: { files: [], validations: [], pluginDeliveries: [{
          pluginId: "checklist", projectRevision: 3,
          decision: { type: "create-plugin" }, authorization: { status: "authorized" },
          delivery: { status: "statically-verified", lastSuccessfulStage: "composed",
            stages: { created: true, registered: true, composed: true, verified: false },
            blockers: [], instanceIds: ["checklist-main"] },
          verification: { static: "pass", runtime: "not-run", geometry: "not-run" },
        }] },
      } },
    ]);
  }));
  const { container } = await mount();
  await act(async () => { (container.querySelector('.creator-question-card input') as HTMLInputElement).click(); });
  await act(async () => { (container.querySelector('.creator-question-card button') as HTMLButtonElement).click(); });
  expect(container.textContent).toContain("静态检查通过，Runtime 与浏览器未验证");
  expect(container.textContent).not.toContain("无效的修改回执");
  expect(container.textContent).not.toContain("交付完成");
});


it("groups consecutive tools while keeping every round of prose and questions visible", async () => {
  sessionStorage.setItem("agent-ui-creator-conversation:workspace-1", JSON.stringify({
    threadId: "thread-1", agentMessages: [], items: [
      { kind: "message", id: "prose-1", role: "assistant", content: "先检查现有布局。" },
      { kind: "tool", id: "tool-1", name: "inspect_ui_project", arguments: "{}", result: "observed", status: "completed" },
      { kind: "tool", id: "tool-2", name: "read_file", arguments: "{}", result: "source", status: "completed" },
      { kind: "message", id: "prose-2", role: "assistant", content: "接下来修改布局。" },
      { kind: "tool", id: "tool-3", name: "mutate_app_ui_model", arguments: "{}", error: "stale reference", status: "failed" },
      { kind: "message", id: "prose-3", role: "assistant", content: "修改遇到错误，需要重新检查。" },
      question,
    ],
  }));
  const { container } = await mount();
  const groups = container.querySelectorAll<HTMLDetailsElement>(".creator-tool-group");
  expect(groups).toHaveLength(2);
  expect(groups[0]!.open).toBe(false);
  expect(groups[0]!.querySelector("summary")!.textContent).toContain("工具调用 · 2 次");
  expect(groups[1]!.querySelector("summary")!.textContent).toContain("1 次失败");
  const prose = [...container.querySelectorAll(".creator-panel-message--assistant")];
  expect(prose.map(item => item.textContent)).toEqual(expect.arrayContaining([
    expect.stringContaining("先检查现有布局。"), expect.stringContaining("接下来修改布局。"), expect.stringContaining("修改遇到错误，需要重新检查。"),
  ]));
  expect(prose.every(item => item.closest(".creator-tool-group") === null)).toBe(true);
  expect(container.querySelector(".creator-question-card")?.closest(".creator-tool-group")).toBeNull();
  await act(async () => { groups[0]!.open = true; });
  expect(groups[0]!.querySelectorAll(".creator-tool-activity")).toHaveLength(2);
});

it("refreshes project data once without clearing the conversation or draft", async () => {
  sessionStorage.clear();
  const calls: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    calls.push(url);
    const value = url.endsWith('/workspace/refresh')
      ? { status: 'ready', workspace: { id: 'workspace-1', name: 'Project', displayPath: '/project' }, project: { mode: 'platform', sourceRoot: 'agent-ui' }, runtime: { status: 'ready' } }
      : url.endsWith('/connection') ? { activeSource: 'mock', configured: true, running: false }
      : url.endsWith('/compatibility') ? { projectId: 'workspace-1', status: 'checked', requirements: [] }
      : url.endsWith('/updates/check') ? { plugins: [], fingerprint: 'refreshed' }
      : { projectId: 'workspace-1', recordings: [{ id: 'local:new.jsonl' }], scenarios: [] };
    return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetcher);
  const { container } = await mount();
  const original = sessionStorage.getItem('agent-ui-creator-conversation:workspace-1');
  const draft = container.querySelector<HTMLTextAreaElement>('#creator-request')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, '保留这个草稿');
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const refresh = container.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!;
  await act(async () => { refresh.click(); refresh.click(); });
  expect(calls).toEqual([
    '/__agent-ui/creator/workspace/refresh', '/__agent-ui/creator/connection',
    '/__agent-ui/creator/mock', '/__agent-ui/creator/mock/compatibility', '/__creator/updates/check',
  ]);
  expect(draft.value).toBe('保留这个草稿');
  expect(sessionStorage.getItem('agent-ui-creator-conversation:workspace-1')).toBe(original);
  expect(container.querySelector('.creator-refresh-status')?.textContent).toContain('已刷新项目状态');
});

it("stops resource refresh when workspace inspection fails and keeps full issues in details", async () => {
  sessionStorage.clear();
  const calls: string[] = [];
  const issues = JSON.stringify([{ code: 'invalid_union', path: ['root'] }]);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    return Response.json({ status: 'broken', workspace: { id: 'workspace-1', name: 'Project', displayPath: '/project' }, issues: [{ code: 'AGENT_UI_APP_UI_MODEL_INVALID', message: issues }] });
  }));
  const { container } = await mount();
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!.click(); });
  expect(calls).toEqual(['/__agent-ui/creator/workspace/refresh']);
  expect(container.querySelector('.creator-refresh-status')?.textContent).toContain('相关资源尚未刷新');
  expect(container.querySelector('.creator-panel-empty--error p')?.textContent).not.toContain('invalid_union');
  expect(container.querySelector('details pre')?.textContent).toContain(issues);
});

it("identifies a resource failure without reporting full refresh success", async () => {
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/updates/check')) return new Response('{}', { status: 503 });
    const value = url.endsWith('/workspace/refresh')
      ? { status: 'ready', workspace: { id: 'workspace-1', name: 'Project', displayPath: '/project' }, project: { mode: 'platform', sourceRoot: 'agent-ui' }, runtime: { status: 'ready' } }
      : url.endsWith('/connection') ? { activeSource: 'mock', configured: true, running: false }
      : url.endsWith('/compatibility') ? { projectId: 'workspace-1', status: 'checked', requirements: [] }
      : { projectId: 'workspace-1', recordings: [], scenarios: [] };
    return Response.json(value);
  }));
  const { container } = await mount();
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!.click(); });
  expect(container.querySelector('.creator-refresh-status')?.textContent).toContain('插件更新');
  expect(container.querySelector('.creator-refresh-status')?.textContent).toContain('部分刷新');
});

it("hides upstream names in restored replies and tool details while retaining raw history", async () => {
  const key = "agent-ui-creator-conversation:workspace-1";
  sessionStorage.setItem(key, JSON.stringify({ threadId: "thread-legacy", items: [
    { kind: "message", id: "reply-1", role: "assistant", content: "assistant-ui Conversation Runtime" },
    { kind: "tool", id: "tool-1", name: "inspect_ui_plugin", status: "completed", arguments: '{"pluginId":"reasoning"}', result: "Assistant UI renderer" },
  ], agentMessages: [{ id: "reply-1", role: "assistant", content: "assistant-ui Conversation Runtime" }] }));
  const { container } = await mount();
  expect(container.textContent).toContain("Agent UI Conversation Runtime");
  expect(container.textContent).toContain("reasoning");
  expect(container.textContent).not.toMatch(/assistant[ _-]?ui/i);
  expect(sessionStorage.getItem(key)).toContain("reasoning");
  expect(sessionStorage.getItem(key)).toContain("assistant-ui Conversation Runtime");
});

it("sends the original YST request through Creator tools once and keeps ordinary messages unchanged", async () => {
  sessionStorage.clear();
  const requests: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { runId: string; threadId: string };
    requests.push(body);
    return stream([
      { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
      { type: "RUN_FINISHED", threadId: body.threadId, runId: body.runId },
    ]);
  });
  const { container } = await mount();
  const input = container.querySelector("textarea")!;
  const send = async (text: string, scoped: boolean) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.form!.textContent?.includes("Creator 工具")).toBe(scoped);
    await act(async () => input.form!.requestSubmit());
  };
  const request = "接入一事通登录，在侧边栏展示当前用户";
  await send(request, true);
  await send("把侧边栏加宽", false);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({ forwardedProps: { creatorTools: "yst-login" }, messages: [{ role: "user", content: request }] });
  expect(requests[1]).not.toHaveProperty("forwardedProps.creatorTools");
});

it("explains missing HTTP MCP support on a YST request without retrying in native mode", async () => {
  sessionStorage.clear();
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { runId: string; threadId: string };
    return stream([
      { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
      { type: "RUN_ERROR", code: "CREATOR_ACP_HTTP_MCP_UNSUPPORTED", message: "Unsupported transport" },
    ]);
  });
  vi.stubGlobal("fetch", fetcher);
  const { container } = await mount();
  const input = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Connect YST login");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(input.form!.textContent).toContain("用 Creator 工具发送");
  await act(async () => input.form!.requestSubmit());
  expect(container.textContent).toContain("当前 Agent 不支持 HTTP MCP");
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(["assistant", "embedded"] as const)("stops YST installation locally on %s while allowing questions", async mode => {
  sessionStorage.clear();
  const { getWorkspaceState } = await import("../src/ui/workspaceClient.js");
  vi.mocked(getWorkspaceState).mockResolvedValueOnce({
    status: "ready", workspace: { id: "workspace-1", name: "Project", displayPath: "/project" },
    project: { mode, sourceRoot: "agent-ui" }, runtime: { status: "ready" },
  });
  const requests: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { runId: string; threadId: string };
    requests.push(body);
    return stream([
      { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
      { type: "RUN_FINISHED", threadId: body.threadId, runId: body.runId },
    ]);
  });
  const { container } = await mount();
  const input = container.querySelector("textarea")!;
  const send = async (message: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, message);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.form!.textContent).toContain("沿用宿主登录");
    expect(input.form!.textContent).not.toContain("用 Creator 工具发送");
    await act(async () => input.form!.requestSubmit());
  };
  await send("接入一事通登录");
  await send("帮我把 yst-login 插件加到页面");
  await send("Can you enable YST login?");
  await send("请问能帮我接入一事通登录吗？");
  await send("请问能不能帮我接入一事通登录？");
  await send("给这个应用做个一事通登录");
  await send("启用一事通");
  await send("一事通登录，帮我接入");
  await send("接入一事通登录，并告诉我怎么联调");
  await send("给当前应用接入一事通登录，顺便说明一下后端如何配置");
  await send("先说明联调步骤，再接入一事通登录");
  await send("Enable YST login and explain how to test it.");
  expect(requests).toHaveLength(0);
  expect(input.value).toBe("");
  expect(container.textContent).toContain("沿用宿主登录");
  const questions = [
    "为什么一事通登录只支持独立应用？",
    "一事通登录怎么接入？",
    "窗助手为什么不能接入一事通登录？",
    "这个应用支持接入一事通登录吗？",
    "解释下接入一事通登录的流程",
    "说明接入一事通登录的步骤",
    "请介绍接入一事通登录的方法",
    "请解释一下如何接入一事通登录",
    "一事通登录怎么接入，另外帮我添加一个搜索框",
    "How do I integrate YST login?",
  ];
  for (const question of questions) await send(question);
  expect(requests).toHaveLength(questions.length);
  expect(requests.map(item => (item as { messages: { content: string }[] }).messages.at(-1)?.content)).toEqual(questions);
});

it("lets users submit a custom 'other' answer directly on allowOther questions without abandoning", async () => {
  sessionStorage.setItem("agent-ui-creator-conversation:workspace-1", JSON.stringify({
    threadId: "thread-other",
    items: [{
      kind: "question",
      id: "question-other-1",
      interruptId: "interrupt-other-1",
      status: "pending",
      steps: [{
        id: "q_0",
        question: "想要哪种红色调?",
        selectionMode: "single",
        minSelections: 1,
        maxSelections: 1,
        allowOther: true,
        otherLabel: "其他（自定义输入）",
        options: [
          { id: "classic", label: "经典正红（约 #DC2626），醒目" },
          { id: "wine", label: "深红/酒红（约 #B91C1C），沉稳" },
          { id: "coral", label: "亮红/珊瑚红（约 #EF4444），活泼" },
        ],
      }],
    }],
    agentMessages: [{ id: "user-1", role: "user", content: "把主题色改为红色" }],
  }));

  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { threadId: string; runId: string };
    return stream([
      { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
      { type: "RUN_FINISHED", threadId: body.threadId, runId: body.runId, result: { completion: "success" } },
    ]);
  });
  vi.stubGlobal("fetch", fetch);

  const { container } = await mount();
  const confirmButton = container.querySelector('.creator-question-actions button') as HTMLButtonElement;
  expect(confirmButton.disabled).toBe(true);

  const otherInput = container.querySelector(".creator-question-other-input") as HTMLTextAreaElement | null;
  expect(otherInput).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(otherInput, "想要低饱和度的暗砖红，或者再给我几个方案");
    otherInput?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(confirmButton.disabled).toBe(false);

  await act(async () => { confirmButton.click(); });
  expect(fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body));
  expect(body.forwardedProps.command.resume).toEqual({
    interruptId: "interrupt-other-1",
    answers: { q_0: ["__other__:想要低饱和度的暗砖红，或者再给我几个方案"] },
  });
  expect(container.textContent).toContain("想要低饱和度的暗砖红，或者再给我几个方案");
  expect(container.textContent).not.toContain("__other__:");
});
