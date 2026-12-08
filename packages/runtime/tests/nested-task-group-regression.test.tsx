// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { useAui, type AssistantRuntime } from '@assistant-ui/react';
import { HttpAgent } from '@ag-ui/client';
import type { RunAgentInput } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';
import { expect, it, vi } from 'vitest';
import { AgentUILocaleProvider, ConversationThread, ConversationTaskGroup, ConversationToolResult } from '@za38.03/agent-ui-plugins';
import { ConversationRuntimeProvider } from '../src/ConversationRuntimeProvider.js';
import { createEphemeralConversationThreadBinding } from '../src/threads/ephemeral-thread-binding.js';
import { runMockScenario } from '../../creator/src/mock-agent/scenario-runner.js';
import { nestedSubagentRecursiveScenario } from '../../creator/src/mock-agent/builtins/nested-subagent-recursive.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('keeps completed nested tool renderers stable while later subagent text and turns stream', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const previousScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value() {} });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const errors = vi.spyOn(console, 'error');
  const binding = createEphemeralConversationThreadBinding();
  let runtime: AssistantRuntime | undefined;
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime!();
    return <ConversationThread components={{ TaskGroup: ConversationTaskGroup, ToolFallback: ConversationToolResult }} />;
  }
  const factory: NonNullable<Parameters<typeof ConversationRuntimeProvider>[0]['unstable_agentFactory']> = ({ threadId }) => new HttpAgent({
    url: 'http://example.test/agent', threadId,
    fetch: async (_url, init) => {
      const input = RunAgentInputSchema.parse(JSON.parse(String(init.body))) as RunAgentInput;
      const events = runMockScenario(input, nestedSubagentRecursiveScenario, { timingScale: 0.1 });
      const encoder = new TextEncoder();
      return new Response(new ReadableStream<Uint8Array>({ async start(controller) {
        for await (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        controller.close();
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  async function until(predicate: () => boolean) {
    for (let i = 0; i < 400 && !predicate(); i++) await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 5)); });
    expect(predicate()).toBe(true);
  }
  try {
    await act(async () => root.render(<StrictMode><AgentUILocaleProvider locale='en-US'><ConversationRuntimeProvider
      threadBinding={binding} unstable_agentFactory={factory}
    ><Capture /></ConversationRuntimeProvider></AgentUILocaleProvider></StrictMode>));
    await until(() => runtime !== undefined && !runtime.thread.getState().isLoading);
    for (let round = 0; round < 3; round++) {
      await act(async () => { runtime!.thread.append({ role: 'user', content: [{ type: 'text', text: `round ${round}` }], startRun: true }); });
      await until(() => !runtime!.thread.getState().isRunning && container.querySelectorAll('[data-slot="task-card"]').length > round);
      const cards = container.querySelectorAll<HTMLButtonElement>('[data-slot="task-card"] > button');
      await act(async () => cards[cards.length - 1]!.click());
      const expanded = container.querySelectorAll<HTMLButtonElement>('[data-slot="task-card"] > button');
      await act(async () => expanded[expanded.length - 1]!.click());
    }
    expect(container.textContent).toContain('子 Agent B 已完成 Runtime 检查。');
    expect(errors.mock.calls.flat().join(' ')).not.toContain('Maximum update depth');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    errors.mockRestore();
    vi.unstubAllGlobals();
    if (previousScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', previousScrollTo);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  }
});
