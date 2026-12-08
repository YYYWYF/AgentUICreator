// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ConversationMessageMetadataContext } from '@za38.03/agent-ui-runtime/plugin-api';
import {
  ConversationIf,
  useConversation,
  type ConversationMessage,
  type ConversationMessageView,
  type ConversationMessageStatus,
  type MessageSpeaker,
  type ConversationState,
  type ConversationThreadCapabilities,
  type ConversationThreadController,
  type ConversationThreadSnapshot} from "../src/index.js";

const { useAuiMock } = vi.hoisted(() => ({ useAuiMock: vi.fn<() => unknown>() }));
vi.mock("@assistant-ui/react", async importOriginal => ({
  ...await importOriginal<typeof import("@assistant-ui/react")>(),
  useAui: useAuiMock,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

function message(id: string): ConversationMessage & { readonly createdAt: Date; readonly metadata: { readonly custom: Readonly<Record<string, unknown>> } } {
  return { id, role: "assistant", createdAt: new Date(), content: [{ type: "text", text: id }], metadata: { custom: {} } };
}

function store() {
  type NativeThread = Omit<ConversationThreadSnapshot, 'messages'> & { messages: readonly ConversationMessage[] };
  const capabilities: ConversationThreadCapabilities = {
    switchToBranch: true, switchBranchDuringRun: false, edit: true, reload: true, refetchThread: false,
    delete: false, cancel: true, speech: false, dictation: false, voice: false, attachments: false,
    feedback: false, queue: false, answerToolCall: true,
  };
  let thread: NativeThread = {
    messages: [message("first")], isRunning: false, isEmpty: false, isLoading: false,
    isDisabled: false, isSendDisabled: false, hasEarlier: false, isLoadingEarlier: false,
    capabilities, suggestions: [],
  };
  let threads: ConversationState["threads"] = {
    isLoading: false, threadIds: ["A"], archivedThreadIds: [], threadItems: [],
    mainThreadId: 'A', newThreadId: null, isLoadingMore: false, hasMore: false,
    canUnarchive: true, loadError: undefined, switchError: undefined,
  };
  let item: ConversationState["threadListItem"] = {
    id: 'A', remoteId: undefined, externalId: undefined, status: "regular", custom: { agentUiDisabled: false },
  };
  let currentMessage = {
    ...message('first'), isCopied: false, isHovering: false,
    parentId: null as string | null, index: 0, isLast: true, branchNumber: 1, branchCount: 1,
    status: undefined as ConversationMessageStatus | undefined,
  };
  const listeners = new Set<() => void>();
  const client = {
    thread: { getState: vi.fn(() => thread) },
    threads: { getState: vi.fn(() => threads) },
    threadListItem: { getState: vi.fn(() => item) },
    message: { getState: vi.fn(() => currentMessage) },
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }),
  };
  const notify = () => listeners.forEach(listener => listener());
  return {
    client, listeners, notify,
    setThread(next: Partial<NativeThread>) { thread = { ...thread, ...next }; notify(); },
    setLoading(isLoading: boolean) { threads = { ...threads, isLoading }; notify(); },
    setThreads(next: Partial<typeof threads>) { threads = { ...threads, ...next }; notify(); },
    setDisabled(disabled: boolean) { item = { ...item, custom: { agentUiDisabled: disabled } }; notify(); },
    setCopied(isCopied: boolean) { currentMessage = { ...currentMessage, isCopied }; notify(); },
    setMessage(next: Pick<typeof currentMessage, 'id' | 'role' | 'content' | 'createdAt' | 'metadata' | 'isCopied'> & Partial<typeof currentMessage>) {
      currentMessage = { ...currentMessage, ...next }; notify();
    },
  };
}

it('projects loading, policy, capabilities and suggestions without rerendering unrelated selectors', async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  let handle!: ConversationThreadController;
  const renders = { loading: 0, edit: 0, suggestions: 0, messages: 0 };
  let loading = false;
  let edit = true;
  function Consumer() { handle = useConversation(); return null; }
  function Loading() { loading = useConversation(s => s.thread.isLoading); renders.loading++; return null; }
  function Edit() { edit = useConversation(s => s.thread.capabilities.edit); renders.edit++; return null; }
  function Suggestions() { useConversation(s => s.thread.suggestions); renders.suggestions++; return null; }
  function Messages() { useConversation(s => s.thread.messages); renders.messages++; return null; }
  mount();
  await act(async () => root!.render(<><Consumer /><Loading /><Edit /><Suggestions /><Messages /></>));
  const before = { ...renders };
  const initial = handle.getSnapshot();
  await act(async () => source.setThread({ isLoading: true, isDisabled: true, isSendDisabled: true,
    hasEarlier: true, isLoadingEarlier: true, canResume: true }));
  expect(loading).toBe(true);
  expect(renders).toEqual({ ...before, loading: before.loading + 1 });
  expect(handle.getSnapshot()).toMatchObject({ isDisabled: true, isSendDisabled: true, hasEarlier: true, isLoadingEarlier: true, canResume: true });
  expect(handle.getSnapshot().capabilities).toBe(initial.capabilities);
  await act(async () => source.setThread({ capabilities: { ...initial.capabilities, edit: false } }));
  expect(edit).toBe(false);
  expect(renders.edit).toBe(before.edit + 1);
  const suggestions = [{ title: 'Next step', prompt: 'Continue' }];
  await act(async () => source.setThread({ suggestions }));
  expect(handle.getSnapshot().suggestions).toBe(suggestions);
  expect(renders.suggestions).toBe(before.suggestions + 1);
  expect(renders.messages).toBe(before.messages);
  const stable = handle.getSnapshot();
  await act(async () => source.notify());
  expect(handle.getSnapshot()).toBe(stable);
});

it('types thread-list pagination and load errors while preserving their original values', async () => {
  const source = store(); useAuiMock.mockReturnValue(source.client);
  let selected!: ConversationState['threads'];
  function Consumer() { selected = useConversation(s => s.threads); return null; }
  mount(); await act(async () => root!.render(<Consumer />));
  const error = new Error('load failed');
  await act(async () => source.setThreads({ isLoadingMore: true, hasMore: true, loadError: error,
    switchError: { threadId: 'B', error }, threadItems: [{ id: 'B', remoteId: 'remote', externalId: undefined, title: 'Saved', status: 'regular', isRunning: true }] }));
  expect(selected.loadError).toBe(error);
  expect(selected.switchError).toEqual({ threadId: 'B', error });
  expect(selected.threadItems[0]).toMatchObject({ id: 'B', title: 'Saved', isRunning: true });
  expect(selected.isLoadingMore && selected.hasMore).toBe(true);
});

it('keeps capability snapshots stable until a native capability value changes', async () => {
  const source = store(); useAuiMock.mockReturnValue(source.client);
  let selected!: ConversationThreadCapabilities;
  let conversation!: ConversationThreadController;
  function Consumer() { conversation = useConversation(); selected = useConversation(s => s.thread.capabilities); return null; }
  mount(); await act(async () => root!.render(<Consumer />));
  const original = selected;
  const native = { ...original };
  await act(async () => source.setThread({ capabilities: native }));
  expect(selected).toBe(original);
  const snapshot = conversation.getSnapshot();
  await act(async () => { Object.assign(native, { edit: false }); source.notify(); });
  expect(original.edit).toBe(true);
  expect(selected.edit).toBe(false);
  expect(conversation.getSnapshot()).not.toBe(snapshot);
});

function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  return host;
}

it('propagates errors from an available optional scope instead of treating it as missing', async () => {
  const source = store();
  const failure = new Error('available scope failed');
  source.client.message.getState.mockImplementation(() => { throw failure; });
  useAuiMock.mockReturnValue({ ...source.client, optional: { message: source.client.message } });
  function Consumer() { useConversation(s => s.optional.message?.id); return null; }
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mount();
    await expect(act(async () => root!.render(<Consumer />))).rejects.toBe(failure);
  } finally { output.mockRestore(); }
});

it('rejects selecting the optional view itself rather than a concrete field', async () => {
  const source = store(); useAuiMock.mockReturnValue({ ...source.client, optional: {} });
  function Consumer() { useConversation(s => s.optional); return null; }
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mount();
    await expect(act(async () => root!.render(<Consumer />))).rejects.toThrow('CONVERSATION_SELECTOR_MUST_SELECT_FIELD');
  } finally { output.mockRestore(); }
});

it('keeps the rendered thread identity separate from the selected thread and refreshes identity-only changes', async () => {
  const source = store(); source.setThreads({ mainThreadId: 'selected-B' });
  let currentId = 'rendered-A';
  const thread = { ...source.client.thread, __internal_getRuntime: () => ({ getState: () => ({ threadId: currentId }) }) };
  useAuiMock.mockReturnValue({ ...source.client, thread, optional: { thread, threads: source.client.threads } });
  let scoped: string | undefined;
  let selected: string | undefined;
  let handle!: ConversationThreadController;
  function Consumer() {
    handle = useConversation();
    scoped = useConversation(s => s.optional.thread?.threadId);
    selected = useConversation(s => s.optional.threads?.mainThreadId);
    return null;
  }
  mount(); await act(async () => root!.render(<Consumer />));
  expect(scoped).toBe('rendered-A'); expect(selected).toBe('selected-B');
  const previous = handle.getSnapshot();
  await act(async () => { currentId = 'rendered-C'; source.notify(); });
  expect(scoped).toBe('rendered-C'); expect(selected).toBe('selected-B');
  expect(handle.getSnapshot()).not.toBe(previous);
});

it('reads message identity and lifecycle through product selectors across streaming and message changes', async () => {
  const source = store();
  const first = {
    ...message('answer'), content: [{ type: 'text', text: 'hello' }],
    status: { type: 'running' as const }, isCopied: false, parentId: 'question', index: 1,
  };
  source.setMessage(first);
  source.setThread({ messages: [first] });
  useAuiMock.mockReturnValue(source.client);
  function Consumer() {
    const id = useConversation(state => state.message.id);
    const role = useConversation(state => state.message.role);
    const content = useConversation(state => state.message.content);
    const status = useConversation(state => state.message.status);
    const index = useConversation(state => state.message.index);
    const parentId = useConversation(state => state.message.parentId);
    const text = content.flatMap(part => part.type === 'text' ? [part.text] : []).join('');
    return <span>{[id, role, index, parentId, status?.type ?? 'none', text].join('|')}</span>;
  }
  const host = mount();
  await act(async () => root!.render(<Consumer />));
  expect(host.textContent).toBe('answer|assistant|1|question|running|hello');
  await act(async () => source.setMessage({
    ...first, content: [{ type: 'text', text: 'hello world' }], status: { type: 'complete', reason: 'stop' },
  }));
  expect(host.textContent).toBe('answer|assistant|1|question|complete|hello world');
  await act(async () => source.setMessage({
    ...message('next-question'), role: 'user', isCopied: false, status: undefined, index: 2, parentId: 'answer',
  }));
  expect(host.textContent).toBe('next-question|user|2|answer|none|next-question');
  expect(first.content).toEqual([{ type: 'text', text: 'hello' }]);
});

it.each([false, true])('does not invent a message location for an unbound part (message scope=%s)', async hasMessage => {
  const source = store();
  const part = { type: 'text' as const, text: 'standalone', status: { type: 'complete' as const } };
  useAuiMock.mockReturnValue({
    ...source.client,
    part: { getState: () => part },
    optional: hasMessage ? { message: { getState: () => ({ ...message('unrelated'), parts: [] }) } } : {},
  });
  let renders = 0;
  function Consumer() {
    const current = useConversation(state => state.part);
    renders++;
    expect(current).toMatchObject({ messageId: undefined, index: undefined, type: 'text', text: 'standalone' });
    return null;
  }
  mount();
  await act(async () => root!.render(<Consumer />));
  expect(renders).toBe(1);
  await act(async () => source.notify());
  expect(renders).toBe(1);
});

it('unifies live metadata in message selectors, thread selectors and imperative snapshots without mutating native messages', async () => {
  const source = store();
  const native = { ...message('answer'), createdAt: new Date(), metadata: { custom: {} } };
  source.setThread({ messages: [native] });
  source.setMessage({ ...native, isCopied: false });
  useAuiMock.mockReturnValue(source.client);
  let revision = 0;
  let custom: Readonly<Record<string, unknown>> = {};
  const listeners = new Set<() => void>();
  const port = {
    read: () => custom,
    getRevision: () => revision,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  let handle!: ConversationThreadController;
  let messages: readonly ConversationMessageView[] = [];
  let speaker: MessageSpeaker | null | undefined;
  const expert = { id: 'developer', name: 'Expert', avatarUrl: '/experts/developer.png' };
  const renders = { speaker: 0, messages: 0, running: 0, handle: 0 };
  function Speaker() { speaker = useConversation(state => state.message.speaker); renders.speaker++; return <span>{speaker?.name}</span>; }
  function Messages() { messages = useConversation(state => state.thread.messages); renders.messages++; return null; }
  function Running() { useConversation(state => state.thread.isRunning); renders.running++; return null; }
  function Handle() { handle = useConversation(); renders.handle++; return null; }
  const host = mount();
  await act(async () => root!.render(<ConversationMessageMetadataContext.Provider value={port}>
    <Speaker /><Messages /><Running /><Handle />
    <ConversationIf condition={state => state.message.speaker?.id === 'developer'}><span data-testid='speaker-visible' /></ConversationIf>
  </ConversationMessageMetadataContext.Provider>));
  const initial = { ...renders };
  await act(async () => { custom = { speaker: expert }; revision++; for (const listener of listeners) listener(); });
  expect(host.textContent).toBe('Expert');
  expect(host.querySelector('[data-testid="speaker-visible"]')).not.toBeNull();
  expect(messages[0]?.speaker).toEqual(expert);
  expect(messages[0]?.metadata?.custom?.speaker).toBe(expert);
  expect(handle.getSnapshot().messages[0]?.speaker).toEqual(expert);
  expect(handle.getSnapshot().messages[0]?.metadata?.custom?.speaker).toBe(expert);
  expect(speaker).toEqual(expert);
  expect(renders.speaker).toBe(initial.speaker + 1);
  expect(renders.messages).toBe(initial.messages + 1);
  expect(renders.running).toBe(initial.running);
  expect(renders.handle).toBe(initial.handle);
  expect(native.metadata.custom).toEqual({});
  expect(native).not.toHaveProperty('speaker');
  const snapshot = handle.getSnapshot();
  expect(handle.getSnapshot()).toBe(snapshot);
  const stableSpeaker = speaker;
  const speakerRenders = renders.speaker;
  await act(async () => { custom = { speaker: { ...expert }, trace: 'updated' }; revision++; for (const listener of listeners) listener(); });
  expect(speaker).toBe(stableSpeaker);
  expect(renders.speaker).toBe(speakerRenders);
  expect(handle.getSnapshot().messages[0]?.metadata?.custom?.trace).toBe('updated');
  const updatedSnapshot = handle.getSnapshot();
  await act(async () => { revision++; for (const listener of listeners) listener(); });
  expect(handle.getSnapshot()).toBe(updatedSnapshot);
  await act(async () => root!.unmount()); root = undefined;
  expect(listeners.size).toBe(0);
});

const speakerCases: Array<{ label: string; value: unknown; expected: MessageSpeaker | null | undefined }> = [
  { label: 'missing', value: undefined, expected: undefined },
  { label: 'explicit fallback reset', value: null, expected: null },
  { label: 'invalid primitive', value: 'developer', expected: undefined },
  { label: 'invalid array', value: [], expected: undefined },
  { label: 'blank identity', value: { id: ' ', name: 'Expert' }, expected: undefined },
  { label: 'invalid name', value: { id: 'developer', name: 1 }, expected: undefined },
  { label: 'invalid optional avatar', value: { id: 'developer', name: 'Expert', avatarUrl: 1 }, expected: { id: 'developer', name: 'Expert' } },
];
it.each(speakerCases)('normalizes $label identity consistently for scoped and historical message views', async ({ value, expected }) => {
  const source = store();
  const native = { ...message('history'), metadata: { custom: { speaker: value } } };
  source.setThread({ messages: [native] });
  source.setMessage({ ...native, isCopied: false });
  useAuiMock.mockReturnValue(source.client);
  let speaker: MessageSpeaker | null | undefined;
  let handle!: ConversationThreadController;
  function Consumer() { speaker = useConversation(state => state.message.speaker); handle = useConversation(); return null; }
  mount();
  await act(async () => root!.render(<Consumer />));
  expect(speaker).toEqual(expected);
  expect(handle.getSnapshot().messages[0]?.speaker).toEqual(expected);
  expect(handle.getSnapshot().messages[0]?.metadata?.custom?.speaker).toBe(value);
  expect(native).not.toHaveProperty('speaker');
});

it('keeps speaker references stable across text and copied-state updates, then reacts to avatar changes and an explicit fallback reset', async () => {
  const source = store();
  const expert = { id: 'developer', name: 'Expert', avatarUrl: '/one.png' };
  const native = { ...message('answer'), metadata: { custom: { speaker: expert } } };
  source.setThread({ messages: [native] });
  source.setMessage({ ...native, isCopied: false });
  useAuiMock.mockReturnValue(source.client);
  let current: MessageSpeaker | null | undefined;
  let renders = 0;
  function Consumer() { current = useConversation(state => state.message.speaker); renders++; return null; }
  mount();
  await act(async () => root!.render(<Consumer />));
  const initial = current;
  const before = renders;
  await act(async () => {
    source.setMessage({ ...native, content: [{ type: 'text', text: 'streamed' }], metadata: { custom: { speaker: { ...expert }, trace: 'changed' } }, isCopied: false });
    source.setCopied(true);
  });
  expect(current).toBe(initial);
  expect(renders).toBe(before);
  await act(async () => source.setMessage({ ...native, metadata: { custom: { speaker: { ...expert, avatarUrl: '/two.png' } } }, isCopied: false }));
  expect(current?.avatarUrl).toBe('/two.png');
  expect(renders).toBe(before + 1);
  await act(async () => source.setMessage({ ...native, metadata: { custom: { speaker: null } }, isCopied: false }));
  expect(current).toBeNull();
  expect(native.metadata.custom.speaker).toBe(expert);
});

it("reads the latest snapshot without subscribing or eagerly reading any scope", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  let conversation!: ConversationThreadController;
  let renders = 0;
  function Consumer() { conversation = useConversation(); renders++; return null; }
  mount();
  await act(async () => root!.render(<Consumer />));
  const initial = conversation;
  expect(source.client.subscribe).not.toHaveBeenCalled();
  for (const scope of [source.client.thread, source.client.threads, source.client.message, source.client.threadListItem]) {
    expect(scope.getState).not.toHaveBeenCalled();
  }
  const first = conversation.getSnapshot();
  expect(conversation.getSnapshot()).toBe(first);
  await act(async () => source.setThread({ messages: [message("first"), message("second")], state: { orderId: "O-1" }, isRunning: true }));
  expect(renders).toBe(1);
  expect(conversation).toBe(initial);
  const latest = conversation.getSnapshot();
  expect(latest).toMatchObject({ state: { orderId: "O-1" }, isRunning: true });
  expect(latest.messages.flatMap(value => value.content)).toEqual([
    { type: "text", text: "first" }, { type: "text", text: "second" },
  ]);
  expect(source.listeners.size).toBe(0);
});

it("only renders consumers whose selected value changed", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  const renders = { loading: 0, messages: 0, running: 0, snapshot: 0 };
  function Loading() { const value = useConversation(state => state.threads.isLoading); renders.loading++; return <span>{String(value)}</span>; }
  function Messages() { const value = useConversation(state => state.thread.messages); renders.messages++; return <span>{value.length}</span>; }
  function Running() { const value = useConversation(state => state.thread.isRunning); renders.running++; return <span>{String(value)}</span>; }
  function Snapshot() { useConversation(state => state.thread); renders.snapshot++; return null; }
  mount();
  await act(async () => root!.render(<><Loading /><Messages /><Running /><Snapshot /></>));
  expect(renders).toEqual({ loading: 1, messages: 1, running: 1, snapshot: 1 });
  await act(async () => source.setThread({ messages: [message("second")] }));
  expect(renders).toEqual({ loading: 1, messages: 2, running: 1, snapshot: 2 });
  await act(async () => source.setThread({ isRunning: true }));
  expect(renders).toEqual({ loading: 1, messages: 2, running: 2, snapshot: 3 });
  await act(async () => source.setLoading(true));
  expect(renders).toEqual({ loading: 2, messages: 2, running: 2, snapshot: 3 });
  await act(async () => { source.notify(); source.setThread({}); });
  expect(renders).toEqual({ loading: 2, messages: 2, running: 2, snapshot: 3 });
  expect(source.client.message.getState).not.toHaveBeenCalled();
  expect(source.client.threadListItem.getState).not.toHaveBeenCalled();
  await act(async () => root!.unmount());
  root = undefined;
  expect(source.listeners.size).toBe(0);
});

it("preserves scoped message and list-item selectors", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  function Consumer() {
    const copied = useConversation(state => state.message.isCopied);
    const disabled = useConversation(state => state.threadListItem.custom?.agentUiDisabled === true);
    return <span>{String(copied)}/{String(disabled)}</span>;
  }
  const host = mount();
  await act(async () => root!.render(<Consumer />));
  expect(host.textContent).toBe("false/false");
  await act(async () => { source.setCopied(true); source.setDisabled(true); });
  expect(host.textContent).toBe("true/true");
  expect(source.client.thread.getState).not.toHaveBeenCalled();
  expect(source.client.threads.getState).not.toHaveBeenCalled();
});

it("preserves Object.is equality when caching shared state in a Thread snapshot", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  let snapshot!: ConversationThreadSnapshot;
  let renders = 0;
  function Consumer() { snapshot = useConversation(state => state.thread); renders++; return null; }
  mount();
  await act(async () => root!.render(<Consumer />));
  await act(async () => source.setThread({ state: -0 }));
  expect(Object.is(snapshot.state, -0)).toBe(true);
  await act(async () => source.setThread({ state: 0 }));
  expect(Object.is(snapshot.state, 0)).toBe(true);
  await act(async () => source.setThread({ state: Number.NaN }));
  const before = renders;
  await act(async () => source.setThread({ state: Number.NaN }));
  expect(renders).toBe(before);
  expect(Object.is(snapshot.state, Number.NaN)).toBe(true);
});

it("supports changing selectors and switching between subscription and immediate reads", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  let selected: boolean | ConversationThreadController = false;
  function Consumer({ selector }: { selector: ((state: ConversationState) => boolean) | undefined }) {
    selected = useConversation(selector);
    return null;
  }
  mount();
  await act(async () => root!.render(<Consumer selector={undefined} />));
  expect(source.listeners.size).toBe(0);
  await act(async () => root!.render(<Consumer selector={state => state.threads.isLoading} />));
  expect(source.listeners.size).toBe(1);
  await act(async () => source.setLoading(true));
  expect(selected).toBe(true);
  await act(async () => root!.render(<Consumer selector={state => state.thread.isRunning} />));
  expect(selected).toBe(false);
  await act(async () => root!.render(<Consumer selector={undefined} />));
  expect(source.listeners.size).toBe(0);
  expect(typeof selected).toBe("object");
});

it("releases subscriptions on client replacement and reads the newly selected Thread", async () => {
  const first = store();
  const second = store();
  second.setThread({ messages: [message("B")] });
  let latest = "";
  let conversation!: ConversationThreadController;
  function Consumer() {
    conversation = useConversation();
    latest = useConversation(state => state.thread.messages[0]!.id);
    return null;
  }
  mount();
  useAuiMock.mockReturnValue(first.client);
  await act(async () => root!.render(<Consumer />));
  expect(latest).toBe("first");
  expect(first.listeners.size).toBe(1);
  useAuiMock.mockReturnValue(second.client);
  await act(async () => root!.render(<Consumer />));
  expect(first.listeners.size).toBe(0);
  expect(second.listeners.size).toBe(1);
  expect(latest).toBe("B");
  expect(conversation.getSnapshot().messages[0]!.id).toBe("B");
  // A stable canonical client can also switch its active Thread in place.
  await act(async () => second.setThread({ messages: [message("C")] }));
  expect(latest).toBe("C");
  expect(conversation.getSnapshot().messages[0]!.id).toBe("C");
});

it("provides explicit subscriptions with cleanup and fresh snapshots", async () => {
  const source = store();
  useAuiMock.mockReturnValue(source.client);
  let conversation!: ConversationThreadController;
  function Consumer() { conversation = useConversation(); return null; }
  mount();
  await act(async () => root!.render(<Consumer />));
  const snapshots: ConversationThreadSnapshot[] = [];
  const unsubscribe = conversation.subscribe(() => snapshots.push(conversation.getSnapshot()));
  expect(source.listeners.size).toBe(1);
  source.setThread({ isRunning: true });
  expect(snapshots.at(-1)?.isRunning).toBe(true);
  unsubscribe();
  source.setThread({ isRunning: false });
  expect(snapshots).toHaveLength(1);
  expect(source.listeners.size).toBe(0);
});
