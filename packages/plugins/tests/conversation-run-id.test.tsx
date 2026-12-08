// @vitest-environment jsdom
import { ThreadPrimitive, useAui, type AssistantRuntime } from '@assistant-ui/react';
import type { RunAgentInput } from '@ag-ui/client';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ConversationRuntimeProvider, projectLangChainHistory,
  type ConversationThreadBinding,
} from '@za38.03/agent-ui-runtime';
import { useConversation, type ConversationThreadController, type ConversationMessageView } from '../src/index.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error('CONVERSATION_RUN_ID_DID_NOT_SETTLE');
}

it.each([false, true])('keeps feedback bound to the selected answer run across rounds and restored history (custom=%s)', async custom => {
  let native!: AssistantRuntime;
  let conversation!: ConversationThreadController;
  let selectedMessages: readonly ConversationMessageView[] = [];
  const requests: RunAgentInput[] = [];
  const finishers: (() => void)[] = [];
  const feedback = vi.fn<(messageId: string, runId: string) => void>();
  const binding: ConversationThreadBinding = {
    getThreadId: () => 'thread', subscribe: () => () => {}, createNewThread: async () => 'new',
    getThreadListSnapshot: () => ({ threads: [{ id: 'thread', status: 'regular' }], archivedThreads: [] }),
    loadThread: async () => ({ messages: projectLangChainHistory([
      { id: 'saved', type: 'ai', content: 'Saved answer', additional_kwargs: { metadata: { runId: 'saved-run' } } },
      { id: 'question', type: 'human', content: 'Another question' },
      { id: 'missing', type: 'ai', content: 'Answer without a saved run ID' },
    ]) }),
  };
  function Capture() {
    native = useAui().threads.__internal_getAssistantRuntime!();
    conversation = useConversation();
    selectedMessages = useConversation(state => state.thread.messages);
    return null;
  }
  function Answer() {
    const messageId = useConversation(state => state.message.id);
    const runId = useConversation(state => state.message.runId);
    return <button data-message={messageId} data-run={runId} disabled={!runId}
      onClick={() => { if (runId) feedback(messageId, runId); }}>like</button>;
  }
  function UserMessage() { return null; }
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<ConversationRuntimeProvider endpoint='https://example.test/agent' threadBinding={binding}
    beforeRequest={custom ? () => ({ runId: `business-${requests.length + 1}` }) : undefined}
    fetch={async (_url, init) => {
      const input = JSON.parse(String(init.body)) as RunAgentInput;
      requests.push(input);
      const messageId = `answer-${requests.length}`;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        const emit = (event: object) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        emit({ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId });
        emit({ type: 'TEXT_MESSAGE_START', role: 'assistant', messageId });
        emit({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: 'Answer' });
        finishers.push(() => {
          emit({ type: 'TEXT_MESSAGE_END', messageId });
          emit({ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId });
          controller.close();
        });
      } });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    }}><Capture /><ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage: Answer }} /></ConversationRuntimeProvider>));
  await until(() => !!native && !native.thread.getState().isLoading);
  expect(native.thread.getState().messages.filter(message => message.role === 'assistant').map(message => message.id)).toEqual(['saved', 'missing']);
  const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-message="${id}"]`)!;
  expect(button('saved').dataset.run).toBe('saved-run');
  expect(button('missing').disabled).toBe(true);
  expect(conversation.message('missing').getSnapshot().runId).toBeUndefined();

  for (let count = 1; count <= 2; count++) {
    await act(async () => native.thread.append(`Question ${count}`));
    await until(() => requests.length === count && selectedMessages.some(message => message.runId === requests[count - 1]!.runId));
    const runId = requests[count - 1]!.runId;
    const answer = selectedMessages.find(message => message.runId === runId)!;
    expect(answer.runId).toBeTruthy();
    expect(button(answer.id).dataset.run).toBe(runId);
    expect(conversation.message(answer.id).getSnapshot().runId).toBe(runId);
    await act(async () => finishers[count - 1]!());
    await until(() => !conversation.getSnapshot().isRunning);
    expect(conversation.getSnapshot().messages.find(message => message.id === answer.id)?.runId).toBe(runId);
  }

  const first = selectedMessages.find(message => message.runId === requests[0]!.runId)!;
  await act(async () => { button(first.id).click(); button('saved').click(); });
  expect(feedback.mock.calls).toEqual([[first.id, requests[0]!.runId], ['saved', 'saved-run']]);
  expect(requests[0]!.runId).not.toBe(requests[1]!.runId);
  expect(conversation.message('missing').getSnapshot().runId).toBeUndefined();
});
