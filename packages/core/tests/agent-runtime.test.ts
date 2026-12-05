import { describe, expect, it, vi } from "vitest";

import {
  createAgentRuntime,
  type AgentExecution,
  type AgentInterrupt,
  type AgentTransport,
  type AgentUserInput,
} from "../src/index.js";
import { MockAgentTransport } from "../src/testing/index.js";

function describeExecution(execution: AgentExecution): string {
  switch (execution.type) {
    case "tool":
      return `${execution.name}:${execution.arguments}`;
    case "reasoning":
      return execution.messageIds.join(",");
    case "step":
      return execution.name;
    case "subagent":
      return execution.description ?? execution.name;
  }
}

describe("protocol-independent runtime delegation", () => {
  it("replaces shared state and applies updates against the latest transport snapshot without sending", () => {
    const transport = new MockAgentTransport<{ count: number; removed?: boolean }>({ initialState: { count: 0, removed: true } });
    const send = vi.spyOn(transport, "sendMessage");
    const runtime = createAgentRuntime({ transport });
    const listener = vi.fn();
    runtime.subscribe(listener);
    runtime.setState({ count: 1 });
    runtime.setState(previous => ({ count: (previous?.count ?? 0) + 1 }));
    expect(runtime.getSnapshot().state).toEqual({ count: 2 });
    expect(transport.getSnapshot()).toBe(runtime.getSnapshot());
    expect(listener).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it("retains cached snapshots, releases subscriptions and delegates disposal", async () => {
    const transport = new MockAgentTransport();
    const dispose = vi.spyOn(transport, "dispose");
    const runtime = createAgentRuntime({ transport });
    const listener = vi.fn();
    const unsubscribe = runtime.subscribe(listener);

    expect(runtime.getSnapshot()).toBe(runtime.getSnapshot());
    expect(runtime.getSnapshot()).toBe(transport.getSnapshot());
    const before = runtime.getSnapshot();
    await runtime.sendMessage("Hello");
    expect(runtime.getSnapshot()).not.toBe(before);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await runtime.startNewConversation();
    expect(listener).toHaveBeenCalledTimes(2);
    runtime.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("normalizes string shorthand and preserves structured input", async () => {
    const sendMessage = vi.fn(async (_input: AgentUserInput) => undefined);
    const transport: AgentTransport<{ ready: boolean }> = {
      mode: "recording",
      getSnapshot: () => ({
        conversation: { id: "conversation" },
        messages: [],
        state: { ready: true },
        run: { status: "idle" },
        executions: [],
        interrupts: [],
      }),
      subscribe: () => () => undefined,
      subscribeApplicationEvents: () => () => undefined,
      sendMessage,
      resumeInterrupts: async () => undefined,
      startNewConversation: async () => undefined,
      abort: () => undefined,
    };
    const runtime = createAgentRuntime({ transport });
    const structured: AgentUserInput = {
      content: [
        { type: "text", text: "Inspect" },
        {
          type: "image",
          source: {
            type: "url",
            value: "https://example.test/image.png",
            mimeType: "image/png",
          },
          name: "image.png",
        },
      ],
    };

    await runtime.sendMessage("hello");
    await runtime.sendMessage(structured);

    expect(sendMessage).toHaveBeenNthCalledWith(1, { content: "hello" });
    expect(sendMessage).toHaveBeenNthCalledWith(2, structured);
  });

  it("aborts a pending mock reply without appending it to a new conversation", async () => {
    const runtime = createAgentRuntime({ transport: new MockAgentTransport() });
    const send = runtime.sendMessage("Old request");
    expect(runtime.getSnapshot().run.status).toBe("running");

    runtime.abort();
    expect(runtime.getSnapshot().run.status).toBe("idle");
    await runtime.startNewConversation();
    await send;
    expect(runtime.getSnapshot().messages).toEqual([]);

    await runtime.sendMessage("New request");
    expect(runtime.getSnapshot().messages.map((message) => message.content)).toEqual([
      "New request",
      "Mock agent received: New request",
    ]);
  });

  it("ignores blank input and rejects concurrent send and reset actions", async () => {
    const runtime = createAgentRuntime({ transport: new MockAgentTransport() });
    const before = runtime.getSnapshot();
    await runtime.sendMessage("   ");
    expect(runtime.getSnapshot()).toBe(before);

    const send = runtime.sendMessage("Hello");
    const concurrentSend = runtime.sendMessage("Another request");
    const reset = runtime.startNewConversation();
    await expect(concurrentSend).rejects.toThrow("智能体运行时正在处理另一条消息。");
    await expect(reset).rejects.toThrow("智能体运行时正在处理另一条消息。");
    await send;
  });

  it("accepts a transport with an arbitrary mode and no dispose method", async () => {
    const snapshot = {
      conversation: { id: "memory" },
      messages: [],
      state: { ready: true },
      run: { status: "idle" as const },
      executions: [],
      interrupts: [],
    };
    const transport: AgentTransport<{ ready: boolean }> = {
      mode: "in-memory-test",
      getSnapshot() { return snapshot; },
      subscribe: vi.fn(() => () => undefined),
      subscribeApplicationEvents: vi.fn(() => () => undefined),
      sendMessage: vi.fn(async () => undefined),
      resumeInterrupts: vi.fn(async () => undefined),
      startNewConversation: vi.fn(async () => undefined),
      abort: vi.fn(),
    };
    const runtime = createAgentRuntime({ transport });
    expect(runtime.mode).toBe("in-memory-test");
    expect(runtime.getSnapshot()).toBe(snapshot);
    await runtime.sendMessage("Hello");
    await runtime.startNewConversation();
    runtime.abort();
    runtime.dispose();
    expect(transport.sendMessage).toHaveBeenCalledWith({ content: "Hello" });
    expect(transport.startNewConversation).toHaveBeenCalledOnce();
    expect(transport.abort).toHaveBeenCalledOnce();
  });
});

describe("Runtime Core with MockAgentTransport", () => {
  it("keeps transient application events separate from snapshots", () => {
    const transport = new MockAgentTransport({
      initialState: { selectedFile: "src/App.tsx" },
    });
    const runtime = createAgentRuntime({ transport });
    const snapshot = runtime.getSnapshot();
    const snapshotListener = vi.fn();
    const applicationEventListener = vi.fn();
    runtime.subscribe(snapshotListener);
    const unsubscribe = runtime.subscribeApplicationEvents(
      applicationEventListener,
    );

    transport.emitApplicationEvent({
      name: "workspace.patch.applied",
      payload: { changeId: "change-1" },
      producer: { type: "root" },
    });

    expect(applicationEventListener).toHaveBeenCalledOnce();
    expect(snapshotListener).not.toHaveBeenCalled();
    expect(runtime.getSnapshot()).toBe(snapshot);
    expect(runtime.getSnapshot()).toMatchObject({
      messages: [],
      state: { selectedFile: "src/App.tsx" },
      run: { status: "idle" },
      executions: [],
      interrupts: [],
    });

    unsubscribe();
    transport.emitApplicationEvent({
      name: "workspace.patch.applied",
      payload: { changeId: "change-2" },
      producer: { type: "root" },
    });
    expect(applicationEventListener).toHaveBeenCalledOnce();

    const disposedListener = vi.fn();
    runtime.subscribeApplicationEvents(disposedListener);
    runtime.dispose();
    transport.emitApplicationEvent({
      name: "workspace.patch.applied",
      payload: { changeId: "change-3" },
      producer: { type: "root" },
    });
    expect(disposedListener).not.toHaveBeenCalled();
  });

  it("passes injected semantic executions through without conversion", () => {
    const executions: AgentExecution[] = [
      {
        type: "tool",
        id: "tool-1",
        producer: { type: "root" },
        name: "search",
        status: "awaiting-result",
        arguments: '{"query":"AG-UI"}',
      },
      {
        type: "reasoning",
        id: "reasoning-1",
        producer: { type: "root" },
        status: "completed",
        messageIds: ["reasoning-message-1"],
      },
      {
        type: "step",
        id: "step-1",
        producer: { type: "subagent", id: "researcher" },
        name: "research",
        status: "running",
      },
      {
        type: "subagent",
        id: "researcher",
        producer: { type: "root" },
        name: "Researcher",
        status: "running",
      },
    ];
    const runtime = createAgentRuntime({
      transport: new MockAgentTransport({ initialExecutions: executions }),
    });

    expect(runtime.getSnapshot().executions).toEqual(executions);
    expect(executions.map(describeExecution)).toEqual([
      'search:{"query":"AG-UI"}',
      "reasoning-message-1",
      "research",
      "Researcher",
    ]);
  });

  it("starts with a conversation, configured state, and an idle run", () => {
    const runtime = createAgentRuntime({ transport: new MockAgentTransport({
      initialMessages: [
        {
          id: "assistant-1",
          producer: { type: "root" },
          role: "assistant",
          content: "Ready",
        },
      ],
      initialState: { selectedFile: "src/App.tsx" },
    }) });

    expect(runtime.mode).toBe("mock");
    expect(runtime.getSnapshot()).toMatchObject({
      conversation: { id: expect.any(String) },
      messages: [
        { id: "assistant-1", role: "assistant", content: "Ready" },
      ],
      state: { selectedFile: "src/App.tsx" },
      run: { status: "idle" },
      executions: [],
      interrupts: [],
    });
  });

  it("publishes user and assistant messages through the runtime boundary", async () => {
    const runtime = createAgentRuntime({ transport: new MockAgentTransport() });
    const snapshots: number[] = [];
    const unsubscribe = runtime.subscribe(() => {
      snapshots.push(runtime.getSnapshot().messages.length);
    });

    await runtime.sendMessage("  inspect the UI  ");
    unsubscribe();

    expect(snapshots).toEqual([1, 2]);
    expect(runtime.getSnapshot()).toMatchObject({
      run: { status: "idle", id: expect.any(String) },
      messages: [
        { role: "user", content: "inspect the UI" },
        {
          role: "assistant",
          content: "Mock agent received: inspect the UI",
        },
      ],
    });
  });

  it("creates a fresh conversation and resets messages, state, and run", async () => {
    const runtime = createAgentRuntime({ transport: new MockAgentTransport({
      initialMessages: [
        {
          id: "assistant-1",
          producer: { type: "root" },
          role: "assistant",
          content: "Old context",
        },
      ],
      initialState: { selectedFile: "old.tsx" },
    }) });
    const oldId = runtime.getSnapshot().conversation.id;

    await runtime.startNewConversation();

    expect(runtime.getSnapshot()).toEqual({
      conversation: { id: expect.any(String) },
      messages: [],
      state: {},
      run: { status: "idle" },
      executions: [],
      interrupts: [],
    });
    expect(runtime.getSnapshot().conversation.id).not.toBe(oldId);
  });

  it("projects pending interrupts and resumes only with exact coverage", async () => {
    const interrupts: AgentInterrupt[] = [
      {
        id: "approval-a",
        reason: "tool-approval",
        message: "Approve the tool?",
        producer: { type: "root" },
        toolExecutionId: "tool-a",
      },
      {
        id: "approval-b",
        reason: "human-input",
        producer: { type: "subagent", id: "researcher" },
      },
    ];
    const transport = new MockAgentTransport({ initialInterrupts: interrupts });
    const resume = vi.spyOn(transport, "resumeInterrupts");
    const runtime = createAgentRuntime({ transport });

    expect(runtime.getSnapshot()).toMatchObject({
      run: { status: "awaiting-input" },
      interrupts,
    });
    await expect(runtime.sendMessage("continue"))
      .rejects.toThrow("pending interrupts");
    await expect(runtime.resumeInterrupts([
      { interruptId: "approval-a", status: "resolved" },
      { interruptId: "approval-a", status: "cancelled" },
    ])).rejects.toThrow("duplicate IDs");
    await expect(runtime.resumeInterrupts([
      { interruptId: "approval-a", status: "resolved" },
      { interruptId: "unknown", status: "cancelled" },
    ])).rejects.toThrow("Unknown interrupt response ID");
    await expect(runtime.resumeInterrupts([
      { interruptId: "approval-a", status: "resolved" },
    ])).rejects.toThrow("Missing response for pending interrupt");

    const responses = [
      {
        interruptId: "approval-a",
        status: "resolved" as const,
        payload: { approved: true },
      },
      { interruptId: "approval-b", status: "cancelled" as const },
    ];
    await runtime.resumeInterrupts(responses);

    expect(resume).toHaveBeenCalledWith(responses);
    expect(runtime.getSnapshot().run.status).toBe("idle");
    expect(runtime.getSnapshot().interrupts).toEqual([]);
  });

  it("preserves executions across mock resume and clears them for a fresh message", async () => {
    const executions: AgentExecution[] = [{
      type: "tool",
      id: "tool-a",
      producer: { type: "root" },
      name: "delete_files",
      status: "interrupted",
      arguments: "{}",
    }];
    const transport = new MockAgentTransport({
      initialExecutions: executions,
      initialInterrupts: [{
        id: "approval-a",
        reason: "tool-approval",
        producer: { type: "root" },
        toolExecutionId: "tool-a",
      }],
    });
    const runtime = createAgentRuntime({ transport });
    const statuses: string[] = [];
    runtime.subscribe(() => statuses.push(runtime.getSnapshot().run.status));

    runtime.abort();
    expect(runtime.getSnapshot().run.status).toBe("awaiting-input");
    expect(runtime.getSnapshot().interrupts).toHaveLength(1);
    await runtime.resumeInterrupts([
      { interruptId: "approval-a", status: "resolved" },
    ]);
    expect(statuses).toEqual(["running", "idle"]);
    expect(runtime.getSnapshot().executions).toEqual(executions);

    await runtime.sendMessage("new task");
    expect(runtime.getSnapshot().executions).toEqual([]);
  });

  it("allows abandoning pending interrupts by starting a new conversation", async () => {
    const runtime = createAgentRuntime({
      transport: new MockAgentTransport({
        initialInterrupts: [{
          id: "approval",
          reason: "tool-approval",
          producer: { type: "root" },
        }],
      }),
    });

    await runtime.startNewConversation();

    expect(runtime.getSnapshot()).toMatchObject({
      messages: [],
      executions: [],
      interrupts: [],
      run: { status: "idle" },
    });
  });
});
