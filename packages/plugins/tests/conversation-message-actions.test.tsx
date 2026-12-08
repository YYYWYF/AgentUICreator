// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AssistantRuntimeProvider, ThreadPrimitive, useLocalRuntime,
  type AssistantRuntime, type ChatModelRunOptions, type FeedbackAdapter,
} from '@assistant-ui/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  useConversation, type ConversationMessageController, type ConversationThreadController,
} from '../src/index.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
afterEach(async () => {
  await act(async () => roots.splice(0).forEach(root => root.unmount()));
  document.body.replaceChildren();
});
async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error('Message action did not settle');
}
async function fixture(prefix = 'first') {
  let native!: AssistantRuntime;
  let conversation!: ConversationThreadController;
  const scoped = new Map<string, ConversationMessageController>();
  const runs: ChatModelRunOptions[] = [];
  const feedback = vi.fn<FeedbackAdapter['submit']>();
  const drafts = new Map<string, string>();
  function Capture() { conversation = useConversation(); return null; }
  function Message() {
    const id = useConversation(state => state.message.id);
    drafts.set(id, useConversation(state => state.message.composer.text));
    scoped.set(id, useConversation().message());
    return null;
  }
  function Host() {
    native = useLocalRuntime({ async *run(options) {
      runs.push(options);
      yield { content: [{ type: 'text' as const, text: `${prefix} generation ${runs.length}` }] };
    } }, {
      adapters: { feedback: { submit: feedback } },
      initialMessages: [
        { id: 'question', role: 'user', content: [{ type: 'text', text: `${prefix} question` }] },
        { id: 'answer', role: 'assistant', content: [{ type: 'text', text: `${prefix} answer` }],
          metadata: { custom: { speaker: { id: 'expert', name: 'Expert' } } } },
      ],
    });
    return <AssistantRuntimeProvider runtime={native}><Capture />
      <ThreadPrimitive.Messages components={{ UserMessage: Message, AssistantMessage: Message }} />
    </AssistantRuntimeProvider>;
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  await act(async () => root.render(<Host />));
  return { get native() { return native; }, get conversation() { return conversation; }, scoped, runs, feedback, drafts };
}

it('uses the same handle for current and explicit messages and returns the unified projected view', async () => {
  const f = await fixture();
  const answer = f.conversation.message('answer');
  expect(answer.getSnapshot().id).toBe(f.scoped.get('answer')?.getSnapshot().id);
  expect(f.conversation.message('answer')).toBe(answer);
  expect(answer.getSnapshot().speaker).toEqual({ id: 'expert', name: 'Expert' });
  expect(answer.getSnapshot()).toBe(answer.getSnapshot());
  expect(() => f.conversation.message()).toThrow();
  expect(() => f.conversation.message('missing')).toThrow();
});

it('edits and cancels the existing message draft while leaving the new-message draft intact', async () => {
  const f = await fixture();
  const question = f.conversation.message('question');
  await act(async () => f.native.thread.composer.setText('unsent new message'));
  const listener = vi.fn<() => void>();
  const unsubscribe = f.conversation.subscribe(listener);
  await act(async () => question.beginEdit());
  expect(question.getSnapshot().composer).toMatchObject({ isEditing: true, text: 'first question', canSend: true });
  await act(async () => question.setEditText('cancel this'));
  expect(question.getSnapshot().composer.text).toBe('cancel this');
  expect(f.drafts.get('question')).toBe('cancel this');
  expect(listener).toHaveBeenCalled();
  await act(async () => question.cancelEdit());
  expect(question.getSnapshot().composer.isEditing).toBe(false);
  expect(f.native.thread.composer.getState().text).toBe('unsent new message');
  expect(f.native.thread.getState().messages[0]?.content).toEqual([{ type: 'text', text: 'first question' }]);
  expect(f.runs).toHaveLength(0);
  unsubscribe(); listener.mockClear();
  await act(async () => question.beginEdit());
  expect(listener).not.toHaveBeenCalled();
});

it('saves an edit through the canonical generation lifecycle', async () => {
  const f = await fixture();
  const question = f.conversation.message('question');
  await act(async () => { question.beginEdit(); question.setEditText('edited question'); });
  await act(async () => question.saveEdit());
  await until(() => f.runs.length === 1 && !f.native.thread.getState().isRunning);
  expect(f.runs[0]!.messages[0]?.content).toEqual([{ type: 'text', text: 'edited question' }]);
  expect(f.native.thread.getState().messages.at(-1)?.content).toEqual([{ type: 'text', text: 'first generation 1' }]);
});

it('regenerates a single message with run configuration and switches its native branches', async () => {
  const f = await fixture();
  await act(async () => f.conversation.message('answer').reload({ runConfig: { custom: { choice: 'retry' } } }));
  await until(() => f.runs.length === 1 && !f.native.thread.getState().isRunning);
  expect(f.runs[0]!.runConfig.custom).toEqual({ choice: 'retry' });
  const generatedId = f.native.thread.getState().messages.at(-1)!.id;
  const generated = f.conversation.message(generatedId);
  expect(generated.getSnapshot().branchCount).toBe(2);
  await act(async () => generated.switchToBranch({ position: 'previous' }));
  expect(f.native.thread.getState().messages.at(-1)?.id).toBe('answer');
  await act(async () => f.conversation.message('answer').switchToBranch({ branchId: generatedId }));
  expect(f.native.thread.getState().messages.at(-1)?.id).toBe(generatedId);
  expect(f.runs).toHaveLength(1);
});

it('submits feedback to the requested message, isolated from another agent with matching IDs', async () => {
  const a = await fixture('A');
  const b = await fixture('B');
  const handle = a.conversation.message('answer');
  await act(async () => handle.submitFeedback({ type: 'negative', comment: 'needs detail' }));
  expect(a.feedback).toHaveBeenCalledWith(expect.objectContaining({
    type: 'negative', comment: 'needs detail', message: expect.objectContaining({ id: 'answer', content: [{ type: 'text', text: 'A answer' }] }),
  }));
  expect(b.feedback).not.toHaveBeenCalled();
  expect(handle.getSnapshot().metadata.submittedFeedback).toMatchObject({ type: 'negative', comment: 'needs detail' });
});
