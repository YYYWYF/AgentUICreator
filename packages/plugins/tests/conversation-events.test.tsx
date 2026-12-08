// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AssistantRuntimeProvider, ThreadPrimitive, useLocalRuntime, type AssistantRuntime } from '@assistant-ui/react';
import { afterEach, expect, it } from 'vitest';
import { useConversation, useConversationEvent, type ConversationEventMap, type ConversationThreadController } from '../src/index.js';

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
  throw new Error('Conversation event did not arrive');
}
async function fixture(children: ReactNode = null) {
  let native!: AssistantRuntime;
  let conversation!: ConversationThreadController;
  const edits: Array<{ owner: string; messageId: string | undefined; text: string }> = [];
  function Capture() { conversation = useConversation(); return null; }
  function Message() {
    const owner = useConversation(s => s.message.id);
    useConversationEvent('composer.textChange', payload => edits.push({ owner, messageId: payload.messageId, text: payload.text }));
    return null;
  }
  function Host({ children }: { children: ReactNode }) {
    native = useLocalRuntime({ async *run() { yield { content: [{ type: 'text' as const, text: 'generated' }] }; } }, {
      initialMessages: [
        { id: 'question', role: 'user', content: [{ type: 'text', text: 'question' }] },
        { id: 'answer', role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      ],
    });
    return <AssistantRuntimeProvider runtime={native}><Capture />{children}
      <ThreadPrimitive.Messages components={{ UserMessage: Message, AssistantMessage: Message }} />
    </AssistantRuntimeProvider>;
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const render = async (children: ReactNode) => { await act(async () => root.render(<Host>{children}</Host>)); };
  await render(children);
  return { get native() { return native; }, get conversation() { return conversation; }, render, edits };
}

it('uses the latest callback, changes event subscriptions, and cleans up on unmount', async () => {
  const seen: Array<{ label: string; event: string; payload: unknown }> = [];
  function Listener({ label, event }: { label: string; event: 'composer.textChange' | 'composer.send' }) {
    useConversationEvent(event, payload => seen.push({ label, event, payload }));
    return null;
  }
  const f = await fixture(<Listener label='first' event='composer.textChange' />);
  await act(async () => f.native.thread.composer.setText('one'));
  expect(seen).toHaveLength(1);
  await f.render(<Listener label='latest' event='composer.textChange' />);
  await act(async () => f.native.thread.composer.setText('two'));
  expect(seen.at(-1)).toMatchObject({ label: 'latest', event: 'composer.textChange', payload: { text: 'two', origin: 'external' } });
  await f.render(<Listener label='send' event='composer.send' />);
  const before = seen.length;
  await act(async () => f.native.thread.composer.setText('send me'));
  expect(seen).toHaveLength(before);
  await act(async () => f.native.thread.composer.send());
  await until(() => !f.native.thread.getState().isRunning);
  expect(seen.at(-1)).toMatchObject({ label: 'send', event: 'composer.send', payload: { chars: 7, attachments: 0 } });
  await f.render(null);
  const after = seen.length;
  await act(async () => { f.native.thread.composer.setText('after unmount'); f.native.thread.composer.send(); });
  await until(() => !f.native.thread.getState().isRunning);
  expect(seen).toHaveLength(after);
});

it('keeps the current composer separate from edit composers and lets all observe both', async () => {
  const current: ConversationEventMap['composer.textChange'][] = [];
  const all: ConversationEventMap['composer.textChange'][] = [];
  function Listener() {
    useConversationEvent('composer.textChange', payload => current.push(payload));
    useConversationEvent('composer.textChange', payload => all.push(payload), { scope: 'all' });
    return null;
  }
  const f = await fixture(<Listener />);
  await act(async () => f.native.thread.composer.setText('thread draft'));
  expect(current.at(-1)).toMatchObject({ text: 'thread draft' });
  const before = current.length;
  const question = f.conversation.message('question');
  await act(async () => question.beginEdit());
  await act(async () => question.setEditText('edit draft'));
  expect(current).toHaveLength(before);
  expect(all.at(-1)).toMatchObject({ messageId: 'question', text: 'edit draft' });
  expect(f.edits.filter(item => item.text === 'edit draft')).toEqual([{ owner: 'question', messageId: 'question', text: 'edit draft' }]);
  await act(async () => question.cancelEdit());
});

it('forwards attachment failures with their reason and cleans up on unmount', async () => {
  const seen: ConversationEventMap['composer.attachmentAddError'][] = [];
  function Listener() {
    useConversationEvent('composer.attachmentAddError', payload => seen.push(payload));
    return null;
  }
  const f = await fixture(<Listener />);
  await act(async () => {
    await expect(f.native.thread.composer.addAttachment(new File(['body'], 'note.txt', { type: 'text/plain' }))).rejects.toThrow();
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ reason: 'no-adapter', threadId: f.native.threads.getState().mainThreadId });
  await f.render(null);
  await act(async () => {
    await expect(f.native.thread.composer.addAttachment(new File(['body'], 'second.txt', { type: 'text/plain' }))).rejects.toThrow();
  });
  expect(seen).toHaveLength(1);
});

it('observes native message reload, run start/end, and selection events', async () => {
  const reloaded: ConversationEventMap['message.reload'][] = [];
  const started: ConversationEventMap['thread.runStart'][] = [];
  const ended: ConversationEventMap['thread.runEnd'][] = [];
  const selected: ConversationEventMap['threads.selectionChanged'][] = [];
  function Listener() {
    useConversationEvent('message.reload', payload => reloaded.push(payload), { scope: 'all' });
    useConversationEvent('thread.runStart', payload => started.push(payload));
    useConversationEvent('thread.runEnd', payload => ended.push(payload));
    useConversationEvent('threads.selectionChanged', payload => selected.push(payload));
    return null;
  }
  const f = await fixture(<Listener />);
  const previousThreadId = f.native.threads.getState().mainThreadId;
  await act(async () => f.conversation.message('answer').reload());
  await until(() => ended.length === 1);
  expect(reloaded).toEqual([{ threadId: previousThreadId, messageId: 'answer' }]);
  expect(started).toEqual([{ threadId: previousThreadId }]);
  expect(ended).toEqual([{ threadId: previousThreadId }]);
  await act(async () => { await f.native.threads.switchToNewThread(); });
  expect(selected).toEqual([{ previousThreadId, threadId: f.native.threads.getState().mainThreadId }]);
});

it('isolates all-scope subscriptions between independent agent runtimes', async () => {
  const a: string[] = []; const b: string[] = [];
  function Listener({ seen }: { seen: string[] }) {
    useConversationEvent('composer.textChange', payload => seen.push(payload.text), { scope: 'all' });
    return null;
  }
  const first = await fixture(<Listener seen={a} />);
  const second = await fixture(<Listener seen={b} />);
  await act(async () => first.native.thread.composer.setText('agent A'));
  expect(a).toEqual(['agent A']); expect(b).toEqual([]);
  await act(async () => second.native.thread.composer.setText('agent B'));
  expect(a).toEqual(['agent A']); expect(b).toEqual(['agent B']);
});
