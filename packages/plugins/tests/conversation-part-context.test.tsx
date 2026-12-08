// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AssistantRuntimeProvider, MessagePrimitive, MessagePartPrimitive, ThreadPrimitive,
  groupPartByType, useExternalStoreRuntime, type ThreadMessage,
} from '@assistant-ui/react';
import { afterEach, expect, it } from 'vitest';
import {
  ConversationThreadBase, ConversationToolkitProvider, ConversationToolResult, useConversation,
  type ConversationPartState, type ConversationToolCallProps, type ToolHeaderProps,
} from '../src/index.js';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const captured = new Map<string, ConversationPartState>();
function CapturePart() {
  const part = useConversation(state => state.part);
  const key = `${part.messageId}:${part.index}`;
  captured.set(key, part);
  return <output data-part={key}>{part.type === 'text' ? part.text : part.type}</output>;
}
function PlainMessage() {
  return <MessagePrimitive.Parts>{() => <CapturePart />}</MessagePrimitive.Parts>;
}
const groupBy = groupPartByType({ reasoning: ['group-tools'], 'tool-call': ['group-tools'] });
function GroupedMessage() {
  return <MessagePrimitive.GroupedParts groupBy={groupBy}>
    {({ part, children }) => part.type === 'group-tools' ? children : part.type === 'indicator' ? null : <CapturePart />}
  </MessagePrimitive.GroupedParts>;
}
function fixtureMessage(id: string, content: Extract<ThreadMessage, { role: 'assistant' }>['content']): ThreadMessage {
  return { id, role: 'assistant', content, createdAt: new Date(0),
    status: { type: 'complete', reason: 'stop' },
    metadata: { custom: {}, unstable_state: null, unstable_annotations: [], unstable_data: [], steps: [] },
  };
}
function Runtime({ messages, grouped = false, nested = false }: {
  messages: readonly ThreadMessage[]; grouped?: boolean; nested?: boolean;
}) {
  const runtime = useExternalStoreRuntime({ messages, isRunning: false, onNew: async () => {} });
  function NestedMessage() {
    return <MessagePrimitive.Parts>{() => <><CapturePart />
      <MessagePartPrimitive.Messages components={{ AssistantMessage: PlainMessage, UserMessage: PlainMessage }} />
    </>}</MessagePrimitive.Parts>;
  }
  const Message = nested ? NestedMessage : grouped ? GroupedMessage : PlainMessage;
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Messages components={{ AssistantMessage: Message, UserMessage: Message }} />
  </AssistantRuntimeProvider>;
}
function mount() {
  captured.clear();
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  return host;
}

it.each([false, true])('reports original content positions for text and multiple tools (grouped=%s)', async grouped => {
  const messages = [fixtureMessage('answer', [
    { type: 'text', text: 'prefix' }, { type: 'reasoning', text: 'thinking' },
    { type: 'tool-call', toolCallId: 'a', toolName: 'lookup', args: {}, argsText: '{}', result: 'A' },
    { type: 'tool-call', toolCallId: 'b', toolName: 'lookup', args: {}, argsText: '{}', result: 'B' },
  ])];
  const host = mount();
  await act(async () => root!.render(<Runtime messages={messages} grouped={grouped} />));
  expect([...host.querySelectorAll('[data-part]')].map(node => node.getAttribute('data-part')))
    .toEqual(['answer:0', 'answer:1', 'answer:2', 'answer:3']);
  expect(captured.get('answer:2')).toMatchObject({ type: 'tool-call', toolCallId: 'a', messageId: 'answer', index: 2 });
  expect(captured.get('answer:3')).toMatchObject({ type: 'tool-call', toolCallId: 'b', messageId: 'answer', index: 3 });
  const original = messages[0]!.content[2];
  expect(original).not.toHaveProperty('messageId');
  expect(original).not.toHaveProperty('index');
});

it('follows content updates and new message identities without retaining the old location', async () => {
  const host = mount();
  await act(async () => root!.render(<Runtime messages={[fixtureMessage('first', [{ type: 'text', text: 'hello' }])]} />));
  expect(host.textContent).toBe('hello');
  await act(async () => root!.render(<Runtime messages={[fixtureMessage('first', [{ type: 'text', text: 'hello world' }])]} />));
  expect(host.textContent).toBe('hello world');
  await act(async () => root!.render(<Runtime messages={[fixtureMessage('second', [{ type: 'text', text: 'next' }])]} />));
  expect(host.querySelector('[data-part]')?.getAttribute('data-part')).toBe('second:0');
});

it('keeps nested message ownership separate from the parent tool', async () => {
  const child = fixtureMessage('child', [{ type: 'text', text: 'nested' }]);
  const parent = fixtureMessage('parent', [{
    type: 'tool-call', toolCallId: 'subagent', toolName: 'delegate', args: {}, argsText: '{}', result: 'done', messages: [child],
  }]);
  const host = mount();
  await act(async () => root!.render(<Runtime messages={[parent]} nested />));
  expect([...host.querySelectorAll('[data-part]')].map(node => node.getAttribute('data-part')))
    .toEqual(['parent:0', 'child:0']);
});

it('forwards message location through the tool card to custom component props', async () => {
  let seen: ToolHeaderProps['tool'] | undefined;
  function Header({ tool }: ToolHeaderProps) { seen = tool; return <span>{tool.messageId}:{tool.partIndex}</span>; }
  function Tool(props: ConversationToolCallProps) { return <ConversationToolResult {...props} components={{ Header }} />; }
  function Message() { return <MessagePrimitive.Parts components={{ tools: { Fallback: Tool } }} />; }
  function ToolRuntime() {
    const runtime = useExternalStoreRuntime({ isRunning: false, onNew: async () => {}, messages: [fixtureMessage('owner', [
      { type: 'text', text: 'prefix' },
      { type: 'tool-call', toolCallId: 'call', toolName: 'lookup', args: {}, argsText: '{}', result: 'done' },
    ])] });
    return <AssistantRuntimeProvider runtime={runtime}><ThreadPrimitive.Messages components={{ AssistantMessage: Message, UserMessage: PlainMessage }} /></AssistantRuntimeProvider>;
  }
  mount();
  await act(async () => root!.render(<ToolRuntime />));
  expect(seen).toMatchObject({ toolCallId: 'call', messageId: 'owner', partIndex: 1 });
});

it.each(['fallback', 'toolkit'] as const)('passes location into a custom product renderer (%s)', async mode => {
  let seen: ConversationToolCallProps | undefined;
  function Tool(props: ConversationToolCallProps) { seen = props; return <span>{props.toolCallId}</span>; }
  function Group({ children }: { children?: ReactNode }) { return <>{children}</>; }
  const toolkit = { lookup: { type: 'backend' as const, render: Tool } };
  function ProductRuntime() {
    const runtime = useExternalStoreRuntime({ isRunning: false, onNew: async () => {}, messages: [fixtureMessage('owner', [
      { type: 'text', text: 'prefix' },
      { type: 'tool-call', toolCallId: 'call', toolName: 'lookup', args: {}, argsText: '{}', result: 'done' },
    ])] });
    const thread = <ConversationThreadBase components={{ ToolFallback: Tool, ToolGroup: Group }} />;
    return <AssistantRuntimeProvider runtime={runtime}>
      {mode === 'toolkit' ? <ConversationToolkitProvider toolkit={toolkit}>{thread}</ConversationToolkitProvider> : thread}
    </AssistantRuntimeProvider>;
  }
  mount();
  await act(async () => root!.render(<ProductRuntime />));
  expect(seen).toMatchObject({ toolCallId: 'call', messageId: 'owner', partIndex: 1 });
});
