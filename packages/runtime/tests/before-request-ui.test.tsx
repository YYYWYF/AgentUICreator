// @vitest-environment jsdom
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AgentApplication, createAgentUIProject, createPluginCapabilityCatalog } from "../src/ui/index.js";
import { AgentUIProjectProvider } from "../src/ui/project-context.js";
import { AgentUICompatibilityRoot } from "../src/ui/application/AgentUICompatibilityRoot.js";
import { useAgent, useAgentRuntime, type AgentUIBeforeRequest } from "../src/public.js";
import type { UIPluginDefinition } from "../src/contracts/index.js";
import type { RunAgentInput } from "@ag-ui/client";

const cleanup: (() => void)[] = [];
afterEach(async () => { await act(async () => cleanup.splice(0).reverse().forEach(stop => stop())); vi.unstubAllGlobals(); });
async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error("APPLICATION_REQUEST_DID_NOT_SETTLE");
}

it.each(["React", "Web Component", "multiple embedded Agents"].flatMap(entry =>
  [false, true].map(customRunId => ({ entry, customRunId })),
))("exposes the wire runId through both hooks ($entry, custom=$customRunId)", async ({ entry, customRunId }) => {
  const requests: RunAgentInput[] = [];
  const finishers: (() => void)[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body)) as RunAgentInput;
    requests.push(input);
    const frames = [{ type: "RUN_STARTED", threadId: input.threadId, runId: input.runId },
      { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId, outcome: { type: "success" } }];
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frames[0])}\n\n`));
      finishers.push(() => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frames[1])}\n\n`));
        controller.close();
      });
    } });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  }));
  function View() {
    const host = useAgent();
    const id = useAgent(state => state.runtime?.conversation.id ?? "");
    const running = useAgent(state => state.runtime?.run.status === "running");
    const hostRunId = useAgent(state => state.runtime?.run.id);
    const pluginRunId = useAgentRuntime(state => state.run.id);
    return <><button disabled={running} onClick={() => { void host.sendMessage("hello"); }}>send</button>
      <output data-testid="thread">{id}</output>
      <output data-testid="host-run">{hostRunId}</output>
      <output data-testid="plugin-run">{pluginRunId}</output></>;
  }
  const definition: UIPluginDefinition = { manifest: { id: "view", name: "View", description: "Test", version: "1.0.0" }, Component: View };
  const project = createAgentUIProject({
    appUIModelSource: JSON.stringify({ root: { type: "slot", plugins: [{ pluginId: "view" }] } }),
    pluginCapabilityCatalog: createPluginCapabilityCatalog([{ ...definition, provides: [], inject: [], optionalInject: [], loadDefinition: async () => definition }]),
    capabilityCatalogRevision: "a".repeat(64),
  });
  const hook = customRunId ? vi.fn<AgentUIBeforeRequest>(async input => ({ threadId: input.threadId ?? "business", runId: `business-${requests.length + 1}` })) : undefined;
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node); cleanup.push(() => node.remove(), () => root.unmount());
  await act(async () => root.render(<StrictMode>{entry === "React" ? <AgentApplication project={project} endpoint="/agent" beforeRequest={hook} /> :
    <AgentUIProjectProvider value={project}><AgentUICompatibilityRoot config={entry === "Web Component"
      ? { locale: "zh-CN", endpoint: "/agent", ...(hook ? { beforeRequest: hook } : {}) }
      : { locale: "zh-CN", agents: [{ agentId: "one", endpoint: "/agent", ...(hook ? { beforeRequest: hook } : {}) }] }} emit={() => {}} /></AgentUIProjectProvider>
  }</StrictMode>));
  await until(() => node.querySelector("button") !== null);
  const read = (name: string) => node.querySelector(`[data-testid="${name}"]`)?.textContent;
  expect(read("host-run")).toBe("");
  expect(read("plugin-run")).toBe("");
  for (let count = 1; count <= 2; count++) {
    await act(async () => node.querySelector("button")!.click());
    await until(() => requests.length === count && read("plugin-run") === requests[count - 1]!.runId);
    const runId = requests[count - 1]!.runId;
    expect(runId).toBeTruthy();
    expect(node.querySelector("button")!.disabled).toBe(true);
    expect(read("host-run")).toBe(runId);
    await act(async () => finishers[count - 1]!());
    await until(() => !node.querySelector("button")!.disabled);
    expect(read("host-run")).toBe(runId);
    expect(read("plugin-run")).toBe(runId);
    expect(read("thread")).toBe(requests[0]!.threadId);
  }
  expect(requests[1]!.runId).not.toBe(requests[0]!.runId);
  if (hook) {
    expect(hook.mock.calls.map(([input]) => input.threadId)).toEqual([undefined, "business"]);
    expect(requests.map(input => input.runId)).toEqual(["business-1", "business-2"]);
  }
});
