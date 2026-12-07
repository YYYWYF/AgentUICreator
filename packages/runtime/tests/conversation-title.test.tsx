// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import type { RunAgentInput } from "@ag-ui/client";
import { expect, it, vi } from "vitest";
import { AgentApplication, createAgentUIProject, createPluginCapabilityCatalog } from "../src/ui/index.js";
import type { ConversationTitleGenerator } from "../src/public.js";
import type { UIPluginDefinition } from "../src/contracts/index.js";

async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error("CONVERSATION_TITLE_DID_NOT_SETTLE");
}

it("forwards Agent conversationTitle updates without replacing active threads or changing outgoing messages", async () => {
  let runtime: AssistantRuntime | undefined;
  const requests: RunAgentInput[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body)) as RunAgentInput;
    requests.push(input);
    const events = [
      { type: "RUN_STARTED", threadId: input.threadId, runId: input.runId },
      { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId },
    ];
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime?.();
    return null;
  }
  const definition: UIPluginDefinition = {
    manifest: { id: "capture", name: "Capture", description: "Test", version: "1.0.0" },
    Component: Capture,
  };
  const project = createAgentUIProject({
    appUIModelSource: JSON.stringify({ root: { type: "slot", plugins: [{ pluginId: "capture" }] } }),
    pluginCapabilityCatalog: createPluginCapabilityCatalog([{
      ...definition, provides: [], inject: [], loadDefinition: async () => definition,
    }]),
    capabilityCatalogRevision: "a".repeat(64),
  });
  const first = vi.fn<ConversationTitleGenerator>(text => `First: ${text}`);
  const second = vi.fn<ConversationTitleGenerator>(text => `Second: ${text}`);
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const view = (conversationTitle: ConversationTitleGenerator) => <AgentApplication
    project={project} endpoint="/agent" fetch={fetch} conversationTitle={conversationTitle}
  />;
  try {
    await act(async () => { root.render(view(first)); });
    await until(() => runtime !== undefined && !runtime.thread.getState().isLoading);
    if (!runtime) throw new Error("RUNTIME_UNAVAILABLE");
    const captured = runtime;
    async function send(text: string) {
      const count = requests.length;
      await act(async () => { captured.thread.composer.setText(text); captured.thread.composer.send(); });
      await until(() => requests.length === count + 1 && !captured.thread.getState().isRunning);
    }
    await send("hello");
    await until(() => captured.threads.mainItem.getState().title === "First: hello");
    const threadId = captured.threads.getState().mainThreadId;
    await act(async () => { root.render(view(second)); });
    expect(runtime).toBe(captured);
    expect(captured.threads.getState().mainThreadId).toBe(threadId);
    await send("follow-up");
    expect(captured.threads.mainItem.getState().title).toBe("First: hello");
    expect(first).toHaveBeenCalledExactlyOnceWith("hello");
    expect(second).not.toHaveBeenCalled();
    await act(async () => { await captured.threads.switchToNewThread(); });
    await send("another conversation");
    await until(() => captured.threads.mainItem.getState().title === "Second: another conversation");
    expect(second).toHaveBeenCalledExactlyOnceWith("another conversation");
    expect(captured.threads.getItemById(threadId).getState().title).toBe("First: hello");
    expect(requests.map(input => input.messages)).toMatchObject([
      [{ role: "user", content: "hello" }],
      [{ role: "user", content: "follow-up" }],
      [{ role: "user", content: "another conversation" }],
    ]);
  } finally {
    await act(async () => root.unmount());
    mount.remove();
  }
});
