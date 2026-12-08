// @vitest-environment jsdom
import { act, useMemo, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AuiConfig, AuiProvider, AssistantRuntimeProvider, MessagePartPrimitive, MessagePrimitive,
  ThreadPrimitive, useAui, useExternalStoreRuntime, type ThreadMessage,
} from '@assistant-ui/react';
import { Derived } from '@assistant-ui/store';
import { afterEach, expect, it } from 'vitest';
import { useConversation, type ConversationOptionalState } from '../src/index.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
const seen = new Map<string, ConversationOptionalState>();
afterEach(async () => {
  await act(async () => root?.unmount()); root = undefined;
  document.body.replaceChildren(); seen.clear();
});
function Probe({ label }: { label: string }) {
  const thread = useConversation(s => s.optional.thread);
  const message = useConversation(s => s.optional.message);
  const part = useConversation(s => s.optional.part);
  const threads = useConversation(s => s.optional.threads);
  const threadListItem = useConversation(s => s.optional.threadListItem);
  const matches = useConversation(s => !s.optional.message || s.optional.message === s.message);
  expect(matches).toBe(true);
  seen.set(label, { thread, message, part, threads, threadListItem });
  return <span data-probe={label}>{message?.id ?? 'missing'}</span>;
}
function mount() { const host = document.createElement('div'); document.body.append(host); root = createRoot(host); return host; }
function assistant(id: string, content: Extract<ThreadMessage, { role: 'assistant' }>['content']): ThreadMessage {
  return { id, role: 'assistant', content, createdAt: new Date(0), status: { type: 'complete', reason: 'stop' },
    metadata: { custom: { speaker: { id: 'expert', name: 'Expert' } }, unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [] },
  };
}
const messages = [assistant('answer', [{ type: 'text', text: 'content' }])];
function Runtime({ children, history = messages }: { children: ReactNode; history?: readonly ThreadMessage[] }) {
  const runtime = useExternalStoreRuntime({ messages: history, isRunning: false, onNew: async () => {} });
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}
function Message() { return <><Probe label='message' /><MessagePrimitive.Parts>{() => <Probe label='part' />}</MessagePrimitive.Parts></>; }

it('reads all optional scopes safely outside any conversation provider', async () => {
  const host = mount(); await act(async () => root!.render(<Probe label='outside' />));
  expect(host.textContent).toBe('missing');
  expect(seen.get('outside')).toEqual({ thread: undefined, message: undefined, part: undefined, threads: undefined, threadListItem: undefined });
});

it('provides the existing projected views only where their native scopes are available', async () => {
  mount(); await act(async () => root!.render(<Runtime><Probe label='root' />
    <ThreadPrimitive.Messages components={{ Message }} />
  </Runtime>));
  const outer = seen.get('root')!;
  expect(outer.thread).toBeDefined();
  expect(outer.thread?.threadId).toBe(outer.threads?.mainThreadId);
  expect(outer.message).toBeUndefined(); expect(outer.part).toBeUndefined();
  expect(seen.get('message')?.message?.speaker).toEqual({ id: 'expert', name: 'Expert' });
  expect(seen.get('message')?.part).toBeUndefined();
  expect(seen.get('part')?.part).toMatchObject({ type: 'text', text: 'content', messageId: 'answer', index: 0 });
});

function MessageScope({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const aui = useAui();
  const config = useMemo(() => AuiConfig(enabled ? {
    message: Derived({ source: 'thread', query: { type: 'index', index: 0 }, get: client => client.thread.message({ index: 0 }) }),
  } : {}), [enabled]);
  return <AuiProvider extends={aui} config={config}>{children}</AuiProvider>;
}

it('reacts when a message scope appears and disappears without retaining its old message', async () => {
  mount();
  const render = async (enabled: boolean) => { await act(async () => root!.render(<Runtime>
    <MessageScope enabled={enabled}><Probe label='toggle' /></MessageScope>
  </Runtime>)); };
  await render(false); expect(seen.get('toggle')?.message).toBeUndefined();
  await render(true); expect(seen.get('toggle')?.message?.id).toBe('answer');
  await render(false); expect(seen.get('toggle')?.message).toBeUndefined();
});

it('distinguishes readonly nested message scopes from the selected parent thread', async () => {
  const nested = assistant('child', [{ type: 'text', text: 'nested' }]);
  const history = [assistant('parent', [{ type: 'tool-call', toolCallId: 'delegate', toolName: 'delegate', args: {}, argsText: '{}', result: 'done', messages: [nested] }])];
  function Child() { return <><Probe label='child-message' /><MessagePrimitive.Parts>{() => <Probe label='child-part' />}</MessagePrimitive.Parts></>; }
  function Parent() { return <MessagePrimitive.Parts>{() => <><Probe label='parent-part' />
    <MessagePartPrimitive.Messages components={{ Message: Child }} />
  </>}</MessagePrimitive.Parts>; }
  mount(); await act(async () => root!.render(<Runtime history={history}><ThreadPrimitive.Messages components={{ Message: Parent }} /></Runtime>));
  const parent = seen.get('parent-part')!;
  const child = seen.get('child-part')!;
  expect(child.message?.id).toBe('child');
  expect(child.part?.messageId).toBe('child');
  expect(child.thread?.threadId).toBe('readonly');
  expect(child.threads?.mainThreadId).toBe(parent.threads?.mainThreadId);
  expect(child.thread?.threadId).not.toBe(child.threads?.mainThreadId);
  expect(child.thread?.capabilities.edit).toBe(false);
});
