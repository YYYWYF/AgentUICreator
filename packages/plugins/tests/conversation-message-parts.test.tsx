// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AssistantRuntimeProvider, MessagePartPrimitive, MessagePrimitive, ThreadPrimitive,
  useAui, useExternalStoreRuntime, type AssistantRuntime, type ThreadMessage,
} from '@assistant-ui/react';
import { afterEach, expect, it } from 'vitest';
import {
  useConversation, type ConversationMessagePartState, type ConversationMessageState,
  type ConversationPartState, type ConversationThreadController,
} from '../src/index.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let native!: AssistantRuntime;
let conversation!: ConversationThreadController;
const messagesSeen = new Map<string, ConversationMessageState>();
const partsSeen = new Map<string, readonly ConversationMessagePartState[]>();
const currentParts = new Map<string, ConversationPartState>();
const copyFlags = new Map<string, (value: boolean) => void>();
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined;
  document.body.replaceChildren(); messagesSeen.clear(); partsSeen.clear(); currentParts.clear(); copyFlags.clear();
});

type AssistantMessage = Extract<ThreadMessage, { role: 'assistant' }>;
function assistant(id: string, content: AssistantMessage['content'], status: AssistantMessage['status'] = { type: 'running' }): AssistantMessage {
  return { id, role: 'assistant', content, status, createdAt: new Date(0),
    metadata: { custom: {}, unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [] },
  };
}
function Part() {
  const part = useConversation(s => s.part);
  currentParts.set(`${part.messageId}:${part.index}`, part);
  return part.type === 'tool-call' ? <MessagePartPrimitive.Messages components={{ Message }} /> : null;
}
function CaptureParts() {
  const parts = useConversation(s => s.message.parts);
  const matches = useConversation(s => s.optional.message?.parts === s.message.parts);
  expect(matches).toBe(true);
  if (parts[0]) partsSeen.set(parts[0].messageId, parts);
  return null;
}
function CaptureMessage() {
  const aui = useAui();
  const message = useConversation(s => s.message);
  messagesSeen.set(message.id, message);
  copyFlags.set(message.id, value => aui.message.setIsCopied(value));
  return null;
}
function Message() {
  return <><CaptureParts /><CaptureMessage /><MessagePrimitive.Parts>{() => <Part />}</MessagePrimitive.Parts></>;
}
function CaptureThread() { conversation = useConversation(); return null; }
function Runtime({ messages }: { messages: readonly ThreadMessage[] }) {
  native = useExternalStoreRuntime({ messages, isRunning: messages.some(message => message.role === 'assistant' && message.status.type === 'running'),
    onNew: async () => {}, onEdit: async () => {},
  });
  return <AssistantRuntimeProvider runtime={native}><CaptureThread /><ThreadPrimitive.Messages components={{ Message }} /></AssistantRuntimeProvider>;
}
async function render(messages: readonly ThreadMessage[]) {
  if (!root) {
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  }
  await act(async () => root!.render(<Runtime messages={messages} />));
}

it('reads every part and its individual canonical status from the message scope', async () => {
  const message = assistant('answer', [
    { type: 'text', text: 'prefix' }, { type: 'reasoning', text: 'thinking' },
    { type: 'tool-call', toolCallId: 'done', toolName: 'lookup', args: {}, argsText: '{}', result: 'done' },
    { type: 'tool-call', toolCallId: 'pending', toolName: 'lookup', args: {}, argsText: '{}' },
  ]);
  const original = structuredClone(message);
  await render([message]);
  const parts = partsSeen.get('answer')!;
  expect(parts.map(part => part.status.type)).toEqual(['complete', 'complete', 'complete', 'running']);
  expect(parts.map(part => [part.messageId, part.index])).toEqual([
    ['answer', 0], ['answer', 1], ['answer', 2], ['answer', 3],
  ]);
  expect(parts.map(part => part.type)).toEqual(message.content.map(part => part.type));
  for (const part of parts) expect(Object.entries(part)).toEqual(Object.entries(currentParts.get(`${part.messageId}:${part.index}`)!));
  expect(conversation.message('answer').getSnapshot().parts.map(part => [part.messageId, part.index, part.status]))
    .toEqual(parts.map(part => [part.messageId, part.index, part.status]));
  expect(message).toEqual(original);
  expect(native.thread.getState().messages[0]?.content[0]).not.toHaveProperty('messageId');
});

it.each<AssistantMessage['status']>([
  { type: 'complete', reason: 'stop' },
  { type: 'incomplete', reason: 'cancelled' },
  { type: 'incomplete', reason: 'error', error: 'failed' },
  { type: 'requires-action', reason: 'tool-calls' },
  { type: 'requires-action', reason: 'interrupt' },
])('preserves individual statuses when the message becomes $type/$reason', async status => {
  await render([assistant('answer', [
    { type: 'reasoning', text: 'thinking' },
    { type: 'tool-call', toolCallId: 'pending', toolName: 'lookup', args: {}, argsText: '{}' },
    { type: 'text', text: 'tail' },
  ], status)]);
  const parts = partsSeen.get('answer')!;
  expect(parts[0]?.status).toEqual({ type: 'complete' });
  expect(parts[1]?.status).toEqual(status);
  expect(parts[2]?.status).toEqual(status.type === 'requires-action' ? { type: 'complete' } : status);
});

it('updates on streaming content and completion without changing previous snapshots', async () => {
  await render([assistant('answer', [{ type: 'text', text: 'hello' }])]);
  const initial = partsSeen.get('answer')!;
  const handle = conversation.message('answer');
  expect(handle.getSnapshot().parts).toBe(handle.getSnapshot().parts);
  await render([assistant('answer', [{ type: 'text', text: 'hello world' }])]);
  expect(partsSeen.get('answer')?.[0]).toMatchObject({ text: 'hello world', status: { type: 'running' } });
  expect(partsSeen.get('answer')).not.toBe(initial);
  expect(initial[0]).toMatchObject({ text: 'hello', status: { type: 'running' } });
  await render([assistant('answer', [{ type: 'text', text: 'hello world' }], { type: 'complete', reason: 'stop' })]);
  expect(partsSeen.get('answer')?.[0]?.status.type).toBe('complete');
  expect(handle.getSnapshot().parts[0]?.status.type).toBe('complete');
});

it('keeps parts references stable across unrelated message UI and edit-draft changes', async () => {
  await render([assistant('answer', [{ type: 'text', text: 'saved' }], { type: 'complete', reason: 'stop' })]);
  const initial = partsSeen.get('answer');
  const handle = conversation.message('answer');
  const snapshot = handle.getSnapshot().parts;
  await act(async () => copyFlags.get('answer')!(true));
  expect(partsSeen.get('answer')).toBe(initial);
  expect(handle.getSnapshot().parts).toBe(snapshot);
  await act(async () => { handle.beginEdit(); handle.setEditText('draft'); });
  expect(partsSeen.get('answer')).toBe(initial);
  expect(handle.getSnapshot().parts).toBe(snapshot);
  await act(async () => handle.cancelEdit());
});

it('keeps parent and nested message parts in their own scopes', async () => {
  const child = assistant('child', [{ type: 'text', text: 'nested' }], { type: 'complete', reason: 'stop' });
  await render([assistant('parent', [{
    type: 'tool-call', toolCallId: 'delegate', toolName: 'delegate', args: {}, argsText: '{}', result: 'done', messages: [child],
  }], { type: 'complete', reason: 'stop' })]);
  expect(partsSeen.get('parent')?.[0]).toMatchObject({ messageId: 'parent', index: 0, type: 'tool-call' });
  expect(partsSeen.get('child')?.[0]).toMatchObject({ messageId: 'child', index: 0, type: 'text', text: 'nested' });
});

it('provides an empty parts array for empty messages and complete parts for user messages', async () => {
  const empty = assistant('empty', [], { type: 'complete', reason: 'stop' });
  const user: ThreadMessage = { id: 'question', role: 'user', createdAt: new Date(0), content: [{ type: 'text', text: 'question' }],
    attachments: [], metadata: { custom: {} },
  };
  await render([user, empty]);
  expect(messagesSeen.get('empty')?.parts).toEqual([]);
  expect(partsSeen.get('question')?.[0]).toMatchObject({ messageId: 'question', index: 0, status: { type: 'complete' } });
});
