import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ConversationRuntimeProvider } from "../src/ConversationRuntimeProvider.js";
import type { ConversationLoadedThread, ConversationThreadBinding } from "../src/threads/types.js";

const pause = () => new Promise<void>(resolve => setTimeout(resolve, 10));
async function until(predicate: () => boolean) {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) return;
    await pause();
  }
  throw new Error("Timed out waiting for conversation resume");
}

const user = (id: string) => ({
  id: `${id}-user`, role: "user" as const, content: [{ type: "text", text: "long task" }],
  attachments: [], createdAt: new Date(0), metadata: { custom: {} },
});
const partial = (id: string) => ({
  id: `${id}-partial`, role: "assistant" as const,
  content: [{ type: "text", text: "正在分析 A" }],
  status: { type: "incomplete", reason: "other" }, createdAt: new Date(0),
  metadata: { unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [], custom: {} },
});

async function fixture(histories: Record<string, ConversationLoadedThread>) {
  let runtime!: AssistantRuntime;
  let renderer!: ReactTestRenderer;
  const send = vi.fn(async () => { throw new Error("History must not start a new run"); });
  const binding: ConversationThreadBinding = {
    getThreadId: () => "A",
    subscribe: () => () => {},
    createNewThread: async () => crypto.randomUUID(),
    loadThread: async id => histories[id]!,
    getThreadListSnapshot: () => ({
      threads: Object.keys(histories).map(id => ({ id, status: "regular" as const })),
      archivedThreads: [],
    }),
  };
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime!();
    return null;
  }
  await act(async () => {
    renderer = create(
      <ConversationRuntimeProvider endpoint="http://example.test/agent" threadBinding={binding} fetch={send}>
        <Capture />
      </ConversationRuntimeProvider>,
    );
    await pause();
  });
  const text = (id: string) => runtime.threads.getById(id).getState().messages
    .flatMap(message => message.role === "assistant" ? message.content : [])
    .filter(part => part.type === "text").map(part => part.text).join("");
  return {
    text, send,
    switchTo: async (id: string) => { await act(async () => { await runtime.threads.switchToThread(id); }); },
    dispose: async () => { await act(async () => {
      for (const id of Object.keys(histories)) {
        try { if (runtime.threads.getById(id).getState().isRunning) runtime.threads.getById(id).cancelRun(); } catch {}
      }
      renderer.unmount();
    }); },
  };
}

describe("existing run resumption", () => {
  it("loads ordinary and running-looking history without guessing a resume", async () => {
    const f = await fixture({ A: { messages: [user("A"), partial("A")] } });
    try {
      await until(() => f.text("A").includes("正在分析 A"));
      expect(f.send).not.toHaveBeenCalled();
      expect(f.text("A")).toBe("正在分析 A");
    } finally { await f.dispose(); }
  });

  it("keeps the live SSE stream with its original thread during navigation", async () => {
    const run = { threadId: "A", runId: "existing" };
    let writer!: ReadableStreamDefaultController<Uint8Array>;
    const emit = (event: object) => writer.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    const connect = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        writer = controller;
        emit({ type: "RUN_STARTED", ...run });
        emit({ type: "TEXT_MESSAGE_START", messageId: "answer", role: "assistant" });
        emit({ type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: "First" });
      },
    }), { headers: { "Content-Type": "text/event-stream" } }));
    const f = await fixture({
      A: { messages: [user("A")], connect },
      B: { messages: [user("B")] },
    });
    try {
      await until(() => f.text("A") === "First");
      await f.switchTo("B");
      await act(async () => {
        emit({ type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: " and last" });
        emit({ type: "TEXT_MESSAGE_END", messageId: "answer" });
        emit({ type: "RUN_FINISHED", ...run });
        writer.close();
      });
      await until(() => f.text("A") === "First and last");
      expect(f.text("B")).toBe("");
      await f.switchTo("A");
      expect(f.text("A")).toBe("First and last");
      expect(connect).toHaveBeenCalledOnce();
      expect(f.send).not.toHaveBeenCalled();
    } finally { await f.dispose(); }
  });
});
