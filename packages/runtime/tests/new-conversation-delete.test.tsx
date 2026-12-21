// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import type { RunAgentInput } from "@ag-ui/client";
import { expect, it, vi } from "vitest";
import { ConversationRuntimeProvider } from "../src/ConversationRuntimeProvider.js";
import { createConversationThreadBindingHost } from "../src/ui/agent-ui/conversation/threads/conversation-service-thread-binding.js";
import { createConversationService, createConversationThreadBindingFactory } from "../../plugins/src/plugins/conversation-service/adapters/presentation/service.js";

async function until(ready: () => boolean) {
  for (let i = 0; i < 150 && !ready(); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(ready()).toBe(true);
}

it.each([undefined, "business-id"])("deletes a new conversation without refreshing history (assigned ID: %s)", async assignedId => {
  const remove = vi.fn(async (_id: string) => {});
  const list = vi.fn(async () => [{ id: "old", title: "Previous" }]);
  const service = createConversationService({ dataSource: {
    list, delete: remove,
    get: async id => ({ id, title: "Previous", history: { format: "langchain", messages: [] } }),
  } });
  const host = createConversationThreadBindingHost("old");
  const detach = host.attach(createConversationThreadBindingFactory(service)({ initialThreadId: "old" }));
  const root = createRoot(document.createElement("div"));
  let runtime!: AssistantRuntime;
  let sentId: string | undefined;
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime!();
    return null;
  }
  try {
    await service.refresh();
    await act(async () => root.render(
      <ConversationRuntimeProvider endpoint="https://example.test/agent" threadBinding={host.binding}
        beforeRequest={assignedId === undefined ? undefined : () => ({ threadId: assignedId })}
        fetch={async (_url, init) => {
          const { threadId, runId } = JSON.parse(String(init.body)) as RunAgentInput;
          sentId = threadId;
          const events = [
            { type: "RUN_STARTED", threadId, runId },
            { type: "TEXT_MESSAGE_START", messageId: "answer", role: "assistant" },
            { type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: "Done" },
            { type: "TEXT_MESSAGE_END", messageId: "answer" },
            { type: "RUN_FINISHED", threadId, runId },
          ];
          return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), {
            headers: { "Content-Type": "text/event-stream" },
          });
        }}>
        <Capture />
      </ConversationRuntimeProvider>,
    ));
    await until(() => !!runtime && !runtime.thread.getState().isLoading);
    await act(async () => { await runtime.threads.switchToNewThread(); });
    await act(async () => { runtime.thread.append("Question"); });
    await until(() => runtime.thread.getState().messages.length === 2 && !runtime.thread.getState().isRunning);
    expect(sentId).toBeTruthy();
    expect(sentId).not.toBe("old");
    if (assignedId) expect(sentId).toBe(assignedId);
    await act(async () => { await runtime.threads.mainItem.delete(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith(sentId);
    expect(list).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    detach();
    service.dispose();
  }
});
