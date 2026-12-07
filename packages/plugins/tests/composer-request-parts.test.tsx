import { HttpAgent, type RunAgentInput } from '@ag-ui/client';
import { useAui, type AssistantRuntime, type AttachmentAdapter, type CompleteAttachment, type DictationAdapter } from '@assistant-ui/react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentRuntimeProvider, AgentUIConversationBinding, AgentUIProvider, ConversationRuntimeProvider, useAgent, useAgentRuntime, useConversationRuntimeBridge, type AgentUIHost, type AgentRuntimeController, type ConversationRuntimeBridge, type ConversationLoadedThread } from '@za38.03/agent-ui-runtime';
import { useComposer, type ComposerRequestAdapter, type ComposerData, type ComposerDataOptions } from '../src/composer-data/request.js';
import { useComposerRequestAdapter } from '../src/internal/composer-request-adapter.js';
import { createComposerInputController } from '../src/composer-data/input-controller.js';
import { skillsMessageDataAdapter, readConversationSkillData } from '../src/plugins/skills/adapters/presentation/skill-data.js';
import { requestAdapter as defaultRequestAdapter } from '../src/plugins/composer/adapters/application-request-adapter.js';
import { PluginInstanceProvider } from '@za38.03/agent-ui-runtime/plugin-api';
import type { AgentFrontendToolSource } from '@za38.03/agent-ui-core';
import { findAgUiMessage } from './support/ag-ui-message.js';

import { useConversationA2uiAction } from '../../runtime/src/plugin-api/a2ui.js';

const controllerFactory = () => createComposerInputController({ messageData: skillsMessageDataAdapter });
let tree: ReactTestRenderer | undefined;
afterEach(async () => { await act(async () => tree?.unmount()); tree = undefined; });
async function until(predicate: () => boolean) {
  for (let index = 0; index < 150; index++) {
    if (predicate()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error('Plugin request fixture did not settle');
}
type Callback = ComposerRequestAdapter;
type SharedState = { count?: number; server?: string };
async function fixture(callback: Callback | undefined, options: { pluginId?: string; hold?: boolean; interrupt?: boolean; history?: ConversationLoadedThread; tools?: AgentFrontendToolSource; attachmentAdapter?: AttachmentAdapter; dictationAdapter?: DictationAdapter } = {}) {
  const errors = vi.fn();
  const runs: { input: RunAgentInput; emit(event: Record<string, unknown>): void; finish(): void }[] = [];
  let native!: AssistantRuntime, bridge!: ConversationRuntimeBridge;
  let host!: AgentUIHost<SharedState>, runtime!: AgentRuntimeController<SharedState>;
  let composer!: import("@za38.03/agent-ui-plugins").ComposerController;
  let second!: import("@za38.03/agent-ui-plugins").ComposerController;
  let rendered!: {
    text: string; attachmentNames: readonly string[]; skillId: string | undefined;
    quoteText: string | undefined; isRunning: boolean; canSend: boolean; canCancel: boolean;
  };
  let sendAction!: (action: Readonly<Record<string, unknown>>) => void;
  let active = 'A';
  const deleted = new Set<string>();
  const binding = {
    getThreadId: () => active, activateThread: (id: string) => { active = id; }, subscribe: () => () => {},
    createNewThread: async () => crypto.randomUUID(),
    getThreadListSnapshot: () => ({ threads: [{ id: 'A', status: 'regular' as const }, { id: 'B', status: 'regular' as const }]
      .filter(thread => !deleted.has(thread.id)), archivedThreads: [] }),
    deleteThread: async (id: string) => { deleted.add(id); },
    loadThread: async (id: string) => id === 'A' ? options.history ?? { messages: [] } : { messages: [] },
  };
  function Capture() {
    sendAction = useConversationA2uiAction();
    native = useAui().threads.__internal_getAssistantRuntime!(); bridge = useConversationRuntimeBridge();
    host = useAgent<SharedState>(); runtime = useAgentRuntime<SharedState>();
    composer = useComposer('test');
    second = useComposer('other');
    useComposer(snapshot => snapshot, 'test');
    rendered = { text: composer.text, attachmentNames: composer.attachments.map(attachment => attachment.name),
      skillId: readConversationSkillData(composer.data['standalone:test'])?.id, quoteText: composer.quote?.text, isRunning: composer.isRunning,
      canSend: composer.canSend, canCancel: composer.canCancel };
    useComposerRequestAdapter(callback ? input => callback!(input) : undefined);
    return null;
  }
  function Environment() {
    const { agentRuntime } = useConversationRuntimeBridge();
    return <AgentRuntimeProvider runtime={agentRuntime}><AgentUIConversationBinding /><Capture /></AgentRuntimeProvider>;
  }
  const factory = ({ threadId }: { threadId: string }) => new HttpAgent({ url: 'http://example.test/agent', threadId,
    fetch: async (_url, init) => {
      const input = JSON.parse(String(init.body)) as RunAgentInput;
      const index = runs.length;
      const messageId = `answer-${input.threadId}-${index}`;
      let controller!: ReadableStreamDefaultController<Uint8Array>, ended = false;
      const body = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
      const emit = (event: Record<string, unknown>) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
      const finish = () => {
        emit({ type: 'TEXT_MESSAGE_END', messageId });
        emit({ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId,
          outcome: options.interrupt && index === 0 ? { type: 'interrupt', interrupts: [{ id: 'confirm', reason: 'confirmation' }] } : { type: 'success' } });
        ended = true; controller.close();
      };
      runs.push({ input, emit, finish });
      emit({ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId });
      emit({ type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' });
      emit({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: 'Answer' });
      if (!options.hold) finish();
      init.signal?.addEventListener('abort', () => { if (!ended) { ended = true; controller.error(new Error('Cancelled')); } }, { once: true });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  await act(async () => { tree = create(<AgentUIProvider><ConversationRuntimeProvider inputControllerFactory={controllerFactory} endpoint='http://example.test/agent' threadBinding={binding}
    attachmentAdapter={options.attachmentAdapter} dictationAdapter={options.dictationAdapter} frontendTools={options.tools} ctx={{ tenant: 'host' }} onError={errors} unstable_agentFactory={factory}>
    <PluginInstanceProvider instance={{id:'standalone',pluginId:options.pluginId ?? 'test-plugin',enabled:true}}
      actions={{sendMessage:async()=>{},resumeInterrupts:async()=>{},startNewConversation:async()=>{},abortRun(){}}}
      events={{subscribe:()=>()=>{}}}><Environment /></PluginInstanceProvider>
  </ConversationRuntimeProvider></AgentUIProvider>); });
  await until(() => !native.thread.getState().isLoading);
  return {
    runs, errors, action: (action: Readonly<Record<string, unknown>>) => sendAction(action),
    get native() { return native; }, get bridge() { return bridge; }, get host() { return host; }, get runtime() { return runtime; },
    get rendered() { return rendered; },
    update(next: Callback) { callback = next; },
    async select(data: ComposerData, fallbackText = ':user[Person]{name=business}') {
      const token = `:user[Person]{name=agent-ui-selection-${crypto.randomUUID()}}`;
      await act(async () => { composer.setData(data, { reference: { token, fallbackText, text: '' } }); });
      return token;
    },
    setData(data: ComposerData, options?: ComposerDataOptions) { composer.setData(data, options); },
    secondData(data: ComposerData, options?: ComposerDataOptions) { second.setData(data, options); },
    clearData() { composer.clearData(); },
    get composer() { return composer; },
    message(id: string) { return native.thread.getMessageById(findAgUiMessage(native.thread.getState().messages, id).id); },
    async send(text: string) { await act(async () => { native.thread.composer.setText(text); native.thread.composer.send(); }); },
    async settle(count: number) { await until(() => runs.length === count && !native.thread.getState().isRunning); },
    async close() { await act(async () => tree!.unmount()); tree = undefined; },
  };
}
const external: Callback = ({ request, pluginData }) => {
  if (!Object.hasOwn(pluginData, 'standalone:test')) return request;
  return { ...request, forwardedProps: { ctx: { selected: pluginData['standalone:test'] } } };
};

const forwardData: Callback = ({ request, pluginData }) => ({ ...request, forwardedProps: {
  ...(typeof request.forwardedProps === 'object' && request.forwardedProps !== null
    ? request.forwardedProps as Record<string, unknown> : {}), ...pluginData,
} });

it('updates canonical shared state from Host and Plugin APIs and sends the latest replacement', async () => {
  const f = await fixture(undefined, { hold: true });
  const listener = vi.fn();
  const unsubscribe = f.host.subscribe(listener);
  await act(async () => {
    f.host.setState({ count: 1 });
    f.runtime.setState(previous => ({ ...previous, count: (previous?.count ?? 0) + 1 }));
  });
  expect(f.runs).toHaveLength(0);
  expect(f.host.getSnapshot().runtime?.state).toEqual({ count: 2 });
  expect(f.native.thread.getState().state).toEqual({ count: 2 });
  expect(listener).toHaveBeenCalled();
  await f.send('Use updated state'); await until(() => f.runs.length === 1);
  expect(f.runs[0]!.input.state).toEqual({ count: 2 });
  await act(async () => f.runs[0]!.emit({ type: 'STATE_SNAPSHOT', snapshot: { server: 'latest', count: 5 } }));
  await until(() => f.runtime.getSnapshot().state?.server === 'latest');
  await act(async () => f.runtime.setState(previous => ({ count: (previous?.count ?? 0) + 1 })));
  expect(f.host.getSnapshot().runtime?.state).toEqual({ count: 6 });
  await act(async () => f.runs[0]!.finish()); await f.settle(1);
  await act(async () => f.host.setState({}));
  await f.send('Use empty state'); await until(() => f.runs.length === 2);
  expect(f.runs[1]!.input.state).toEqual({});
  await act(async () => f.runs[1]!.finish()); await f.settle(2);
  unsubscribe();
});

it('shares the Host and Plugin draft, preserves plugin data on config changes and resets the whole draft', async () => {
  const f = await fixture(forwardData);
  const draft = f.host.composer;
  const listener = vi.fn();
  const unsubscribe = draft.subscribe(listener);
  expect(draft.getSnapshot()).toBe(draft.getSnapshot());
  await act(async () => {
    f.host.setState({ count: 9 });
    f.setData({ ticket: 'T1' });
    draft.setText('From Host', { origin: 'external' });
    draft.setQuote({ text: 'Passage', messageId: 'source' });
    draft.setRunConfig({ custom: { businessFlag: true } });
    await draft.addAttachment({ id: 'uploaded', name: 'report.pdf', type: 'file', contentType: 'application/pdf',
      content: [{ type: 'file', data: 'https://example.test/report.pdf', mimeType: 'application/pdf' }] });
  });
  expect(f.composer.getSnapshot()).toMatchObject({ text: 'From Host', quote: { text: 'Passage' }, data: { 'standalone:test': { ticket: 'T1' } } });
  expect(f.composer.attachments.map(attachment => attachment.id)).toEqual(['uploaded']);
  expect(f.runs).toHaveLength(0);
  await act(async () => f.composer.setText('From Plugin'));
  expect(draft.getSnapshot().text).toBe('From Plugin');
  expect(listener).toHaveBeenCalled();
  await act(async () => f.host.sendComposer()); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toMatchObject({ ctx: { tenant: 'host', businessFlag: true }, 'standalone:test': { ticket: 'T1' } });
  await act(async () => {
    f.composer.setText('Reset me'); f.setData({ ticket: 'T2' });
    f.composer.setQuote({ text: 'Next quote', messageId: 'source' });
    await f.composer.addAttachment({ id: 'next', name: 'next', content: [{ type: 'text', text: 'attachment' }] });
    await draft.reset();
  });
  expect(f.composer.getSnapshot()).toMatchObject({ text: '', attachments: [], data: {}, runConfig: {} });
  expect(f.composer.quote).toBeUndefined();
  expect(f.host.getSnapshot().runtime?.state).toEqual({ count: 9 });
  expect(f.native.thread.getState().messages.length).toBeGreaterThan(0);
  unsubscribe();
});

it('keeps fixed Thread state and draft handles isolated while the Host follows the selected Thread', async () => {
  const f = await fixture(undefined);
  const a = f.host.thread('A');
  const draft = f.host.composer;
  const listener = vi.fn();
  const unsubscribe = draft.subscribe(listener);
  await act(async () => { a.setState({ count: 1 }); a.composer.setText('Draft A'); });
  let opening!: Promise<void>;
  await act(async () => { opening = f.host.openThread('B'); });
  await until(() => f.host.getSnapshot().runtime?.conversation.id === 'B');
  await opening;
  expect(f.host.composer).toBe(draft);
  expect(draft.getSnapshot().text).toBe('');
  await act(async () => { f.host.setState({ count: 2 }); draft.setText('Draft B'); a.setState(previous => ({ count: (previous?.count ?? 0) + 2 })); });
  expect(a.getSnapshot().state).toEqual({ count: 3 });
  expect(a.composer.getSnapshot().text).toBe('Draft A');
  expect(f.host.getSnapshot().runtime?.state).toEqual({ count: 2 });
  expect(draft.getSnapshot().text).toBe('Draft B');
  expect(listener).toHaveBeenCalled();
  await act(async () => f.composer.clearAttachments());
  await act(async () => f.composer.reset());
  expect(draft.getSnapshot().text).toBe('');
  expect(a.composer.getSnapshot().text).toBe('Draft A');
  await f.close();
  expect(() => a.setState({})).toThrow('AGENT_UI_SESSION_ENDED');
  expect(() => a.composer.setText('Late')).toThrow('AGENT_UI_SESSION_ENDED');
  expect(() => draft.setText('Late')).toThrow('AGENT_UI_NOT_READY');
  unsubscribe();
});

it('uses the same configured dictation session from Host and Plugin controls', async () => {
  const endListeners = new Set<(result: DictationAdapter.Result) => void>();
  const speechListeners = new Set<(result: DictationAdapter.Result) => void>();
  const stop = vi.fn(async () => {
    for (const listener of endListeners) listener({ transcript: 'Recognized speech', isFinal: true });
  });
  const adapter: DictationAdapter = {
    disableInputDuringDictation: true,
    listen: () => ({
      status: { type: 'running' }, stop, cancel() {},
      onSpeechStart: () => () => {},
      onSpeechEnd: listener => { endListeners.add(listener); return () => { endListeners.delete(listener); }; },
      onSpeech: listener => { speechListeners.add(listener); return () => { speechListeners.delete(listener); }; },
    }),
  };
  const f = await fixture(undefined, { dictationAdapter: adapter });
  await act(async () => f.host.composer.startDictation());
  expect(f.composer.disabled).toBe(true);
  await act(async () => {
    for (const listener of speechListeners) listener({ transcript: 'Recognized speech' });
    f.composer.stopDictation();
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(f.host.composer.getSnapshot()).toMatchObject({ text: 'Recognized speech', disabled: false });
  expect(f.runs).toHaveLength(0);
});

it.each([
  { name: 'empty array', data: [] },
  { name: 'null', data: null },
  { name: 'false', data: false },
  { name: 'zero', data: 0 },
  { name: 'empty string', data: '' },
])('distinguishes a submitted $name from no submitted data', async ({ data }) => {
  const f = await fixture(external);
  await f.send('No submission'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  await act(async () => f.setData(data));
  await f.send('Explicit submission'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { selected: data } });
  await f.send('No new submission'); await f.settle(3);
  expect(f.runs[2]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
});

it('isolates collected values by their automatic owner and clears only the calling owner', async () => {
  const callback = vi.fn<Callback>(({ request }) => request);
  const f = await fixture(callback);
  await act(async () => { f.setData({ own: true }); f.secondData({ other: true }); f.clearData(); });
  expect(f.composer.data).toEqual({ 'standalone:other': { other: true } });
  await f.send('Collected only'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  expect(callback.mock.calls[0]![0].pluginData).toEqual({ 'standalone:other': { other: true } });
  expect(callback.mock.calls[0]![0].sources).toEqual({
    'standalone:other': { pluginId: 'test-plugin', instanceId: 'standalone', name: 'other' },
  });
});

it('reactively exposes one stable controller for text, skill, quote, attachments and run cancellation', async () => {
  const attachmentAdapter: AttachmentAdapter = {
    accept: 'text/plain',
    async add({ file }) {
      return { id: 'draft-file', type: 'file', name: file.name, file,
        status: { type: 'requires-action', reason: 'composer-send' } };
    },
    async remove() {},
    async send(attachment) {
      return { ...attachment, status: { type: 'complete' }, content: [{ type: 'text', text: 'Attachment' }] };
    },
  };
  const f = await fixture(forwardData, { hold: true, attachmentAdapter });
  const controller = f.composer;
  const listener = vi.fn();
  const unsubscribe = controller.subscribe(listener);
  expect(controller.getState()).toBe(controller.getState());
  expect(f.rendered).toMatchObject({ text: '', attachmentNames: [], isRunning: false, canSend: false });
  await act(async () => {
    controller.setText('Question');
    controller.setData({ id: 'research', label: 'Research' });
    controller.setQuote({ text: 'Passage', messageId: 'source' });
    f.secondData({ orderId: 'A1' });
    await controller.addAttachment(new File(['Draft'], 'draft.txt', { type: 'text/plain' }));
  });
  expect(f.composer).toBe(controller);
  expect(f.rendered).toMatchObject({ text: 'Question', attachmentNames: ['draft.txt'],
    skillId: 'research', quoteText: 'Passage', canSend: true });
  expect(controller.attachmentsEnabled).toBe(true);
  expect(controller.attachmentAccept).toBe('text/plain');
  expect(controller.getState().attachments).toBe(controller.attachments);
  expect(listener).toHaveBeenCalled();
  await act(async () => controller.removeAttachment('draft-file'));
  expect(f.rendered.attachmentNames).toEqual([]);
  await expect(controller.removeAttachment('missing')).rejects.toThrow('AGENT_UI_COMPOSER_ATTACHMENT_NOT_FOUND');
  await act(async () => controller.send());
  await until(() => f.runs.length === 1 && f.rendered.isRunning);
  expect(f.rendered).toMatchObject({ text: '', canCancel: true, skillId: undefined });
  expect(f.runs[0]!.input.forwardedProps).toMatchObject({ ctx: { tenant: 'host' },
    'standalone:other': { orderId: 'A1' } });
  await act(async () => { controller.setText('Next draft'); controller.send(); });
  expect(controller.canSend).toBe(false);
  expect(controller.text).toBe('Next draft');
  expect(f.runs).toHaveLength(1);
  expect(controller.getState().queue).toEqual([]);
  await act(async () => controller.cancel());
  await until(() => !f.rendered.isRunning);
  expect(f.composer).toBe(controller);
  expect(f.rendered.canCancel).toBe(false);
  expect(controller.text).toBe('Next draft');
  expect(controller.canSend).toBe(true);
  unsubscribe();
});

it('propagates attachment failures without changing text or the selected skill', async () => {
  const failure = new Error('Attachment failure');
  const f = await fixture(forwardData, { attachmentAdapter: {
    accept: 'text/plain', add: async () => { throw failure; },
    remove: async () => {}, send: async attachment => ({ ...attachment, content: [], status: { type: 'complete' } }),
  } });
  await act(async () => {
    f.composer.setText('Keep this draft');
    f.composer.setData({ id: 'research', label: 'Research' });
    await expect(f.composer.addAttachment(new File(['Draft'], 'draft.txt', { type: 'text/plain' }))).rejects.toBe(failure);
  });
  expect(f.rendered).toMatchObject({ text: 'Keep this draft', skillId: 'research', attachmentNames: [] });
  expect(f.runs).toHaveLength(0);
});

it('gives the final adapter Host fields and one Plugin payload; never merges afterwards', async () => {
  const callback = vi.fn<Callback>(external);
  const f = await fixture(callback);
  const item = { id: 'one', nested: { value: 'original' } };
  const token = await f.select(item);
  item.nested.value = 'mutated';
  await f.send(`${token} Question`); await f.settle(1);
  const received = callback.mock.calls[0]![0];
  expect(received.pluginData).toEqual({ 'standalone:test': [{ id: 'one', nested: { value: 'original' } }] });
  expect(Object.keys(received).sort()).toEqual(['pluginData', 'request', 'sources']);
  const user = f.native.thread.getState().messages.find(message => message.role === 'user')!;
  const entries = user.metadata.custom.agentUIComposerData;
  expect(JSON.stringify(entries).match(/original/gu)).toHaveLength(1);
  expect(received.request.forwardedProps).toHaveProperty('ctx', { tenant: 'host' });
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'one', nested: { value: 'original' } }] } });
  expect(f.runs[0]!.input.messages[0]!.content).toBe('Question');
  expect(JSON.stringify(f.runs[0]!.input)).not.toContain('agent-ui-selection-');
  expect(JSON.stringify(f.runs[0]!.input)).not.toContain('agentUIComposerData');
  await f.send('Next'); await f.settle(2);
  expect(callback.mock.calls[1]![0].pluginData).toEqual({});
});

it('defaults to namespaced data, preserves Host fields, and lets a Plugin replace or clear its own value', async () => {
  const f = await fixture(forwardData);
  await act(async () => { f.setData({ old: true }); f.setData({ value: [1, null, false] }); f.secondData('independent'); });
  await f.send('Default'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' }, 'standalone:test': { value: [1, null, false] }, 'standalone:other': 'independent' });
  await act(async () => { f.setData({ removed: true }); f.clearData(); });
  await f.send('Clean'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
});

it('can remove every forwarded field, including native business fields, or place data under an arbitrary key', async () => {
  const f = await fixture(({ request }) => ({ ...request, forwardedProps: {} }));
  await act(async () => { f.composer.setRunConfig({ custom: { native: true } }); f.setData({ id: 'e1' }); });
  await f.send('Empty'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({});
  f.update(({ request, pluginData }) => ({ ...request, forwardedProps: { business: pluginData } }));
  await act(async () => f.setData({ id: 'e2' }));
  await f.send('Custom'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ business: { 'standalone:test': { id: 'e2' } } });
});

it('normalizes native business fields into ctx before the final adapter without exposing internal configuration', async () => {
  const adapter = vi.fn<Callback>(({ request }) => request);
  const f = await fixture(adapter);
  await act(async () => f.composer.setRunConfig({ custom: { tenant: 'native', nativeField: true } }));
  await f.send('Native fields'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host', nativeField: true } });
  expect(adapter.mock.calls[0]![0].request.forwardedProps).toEqual({ ctx: { tenant: 'host', nativeField: true } });
  const { __agentUIComposerData: snapshot, ...business } = f.native.thread.composer.getState().runConfig.custom ?? {};
  expect(business).toEqual({ tenant: 'native', nativeField: true });
  expect(snapshot).toBeDefined();
});

it('keeps default reference text while making the raw selection available to a custom adapter', async () => {
  const callback = vi.fn<Callback>(({ request }) => request);
  const f = await fixture(callback);
  const token = ':user[Person]{name=employee}';
  await act(async () => f.setData({ id: 'employee' }, { reference: { token, text: token, fallbackText: token } }));
  await f.send(`${token} Question`); await f.settle(1);
  expect(f.runs[0]!.input.messages[0]!.content).toBe(`${token} Question`);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  expect(callback.mock.calls[0]![0].pluginData['standalone:test']).toEqual([{ id: 'employee' }]);
});

it('recomputes edit/reload and excludes removed references', async () => {
  const f = await fixture(external);
  const one = await f.select({ id: 'one' }), two = await f.select({ id: 'two' });
  await f.send(`${one} ${two} Question`); await f.settle(1);
  await act(async () => f.message('answer-A-0').reload()); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'one' }, { id: 'two' }] } });
  const user = f.native.thread.getState().messages.find(message => message.role === 'user')!;
  await act(async () => {
    const edit = f.native.thread.getMessageById(user.id).composer;
    edit.beginEdit(); edit.setText(`${two} Edited`); edit.send();
  });
  await f.settle(3);
  expect(f.runs[2]!.input.messages[0]!.content).toBe('Edited');
  expect(f.runs[2]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'two' }] } });
});

it('rejects invalid JSON before changing the draft data', async () => {
  const f = await fixture(forwardData);
  await act(async () => f.setData({ valid: true }));
  expect(() => f.setData({ value: Number.NaN })).toThrow();
  const cyclic: Record<string, ComposerData> = {}; cyclic.self = cyclic;
  expect(() => f.setData(cyclic)).toThrow();
  await f.send('Valid'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toHaveProperty('standalone:test', { valid: true });
});

it('fails closed for throwing or asynchronous adapters and allows retry after correction', async () => {
  const f = await fixture(() => { throw new Error('Project callback failed'); });
  const token = await f.select({ id: 'one' });
  await f.send(`${token} Question`);
  await until(() => f.errors.mock.calls.length > 0 && !f.native.thread.getState().isRunning);
  expect(f.runs).toHaveLength(0);
  const invalid: unknown = () => Promise.resolve({});
  f.update(invalid as Callback);
  let assistant = f.native.thread.getState().messages.find(message => message.role === 'assistant')!;
  await act(async () => f.native.thread.getMessageById(assistant.id).reload());
  await until(() => f.errors.mock.calls.length > 1 && !f.native.thread.getState().isRunning);
  expect(f.runs).toHaveLength(0);
  f.update(external);
  assistant = f.native.thread.getState().messages.find(message => message.role === 'assistant')!;
  await act(async () => f.native.thread.getMessageById(assistant.id).reload()); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'one' }] } });
});

it('restores original data for an interrupt resume without reading the next draft', async () => {
  const f = await fixture(external, { interrupt: true });
  const token = await f.select({ id: 'saved' });
  await f.send(`${token} Original`); await f.settle(1);
  const history: ConversationLoadedThread = { messages: f.native.thread.getState().messages as unknown as ConversationLoadedThread['messages'] };
  await f.close();
  const restored = await fixture(external, { history });
  await until(() => restored.bridge.agentRuntime.getSnapshot().run.status === 'awaiting-input');
  await act(async () => { restored.native.thread.composer.setText('Unsent next draft'); restored.setData({ id: 'next' }); });
  let task!: Promise<void>;
  await act(async () => { task = restored.bridge.agentRuntime.resumeInterrupts([{ interruptId: 'confirm', status: 'resolved' }]); });
  await restored.settle(1); await task;
  expect(restored.runs[0]!.input.messages).toEqual([]);
  expect(restored.runs[0]!.input).toHaveProperty('resume');
  expect(restored.runs[0]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'saved' }] } });
  expect(restored.native.thread.composer.getState().text).toBe('Unsent next draft');
});

it('preserves submitted data through tool continuation while another Thread runs', async () => {
  let resolveTool!: (result: { content: string }) => void;
  let executing = false;
  const tools: AgentFrontendToolSource = {
    listTools: () => [{ name: 'confirm', description: 'Confirm', inputSchema: { type: 'object', properties: {} } }],
    subscribe: () => () => {}, getRevision: () => 0,
    execute: () => { executing = true; return new Promise(resolve => { resolveTool = resolve; }); },
  };
  const f = await fixture(external, { hold: true, tools });
  const first = await f.select({ id: 'first' });
  await f.send(`${first} First`); await until(() => f.runs.length === 1);
  await act(async () => {
    f.runs[0]!.emit({ type: 'TOOL_CALL_START', toolCallId: 'confirm-1', toolCallName: 'confirm', parentMessageId: 'answer-A-0' });
    f.runs[0]!.emit({ type: 'TOOL_CALL_ARGS', toolCallId: 'confirm-1', delta: '{}' });
    f.runs[0]!.emit({ type: 'TOOL_CALL_END', toolCallId: 'confirm-1' });
    f.runs[0]!.finish();
  });
  await until(() => executing);
  const next = await f.select({ id: 'next' });
  await act(async () => f.native.thread.composer.setText(`${next} Next`));
  await act(async () => f.native.threads.switchToThread('B'));
  await until(() => !f.native.thread.getState().isLoading);
  const other = await f.select({ id: 'other' }); await f.send(`${other} Other`);
  await until(() => f.runs.length === 2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'other' }] } });
  await act(async () => resolveTool({ content: 'confirmed' })); await until(() => f.runs.length === 3);
  expect(f.runs[2]!.input.messages).toMatchObject([{ role: 'tool', content: 'confirmed' }]);
  expect(f.runs[2]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'first' }] } });
  await act(async () => { f.runs[1]!.finish(); f.runs[2]!.finish(); });
  expect(f.runs).toHaveLength(3);
  await act(async () => f.native.threads.switchToThread('A'));
  await until(() => !f.native.thread.getState().isLoading && !f.native.thread.getState().isRunning);
  expect(f.native.thread.composer.getState().text).toBe(`${next} Next`);
  await act(async () => f.native.thread.composer.send()); await until(() => f.runs.length === 4);
  expect(f.runs[3]!.input.forwardedProps).toEqual({ ctx: { selected: [{ id: 'next' }] } });
  await act(async () => f.runs[3]!.finish());
});

it('snapshots unbound third-party data for successive submissions and clears it afterwards', async () => {
  const f = await fixture(forwardData, { hold: true });
  await act(async () => f.setData({ draft: 'first' }));
  await f.send('First'); await until(() => f.runs.length === 1);
  await act(async () => f.setData({ draft: 'second' }));
  await act(async () => f.runs[0]!.finish()); await f.settle(1);
  await f.send('Second'); await until(() => f.runs.length === 2);
  expect(f.runs[1]!.input.forwardedProps).toHaveProperty('standalone:test', { draft: 'second' });
  await act(async () => f.setData({ draft: 'third' }));
  await act(async () => f.runs[1]!.finish()); await f.settle(2);
  await f.send('Third'); await until(() => f.runs.length === 3);
  expect(f.runs[2]!.input.forwardedProps).toHaveProperty('standalone:test', { draft: 'third' });
  await act(async () => f.runs[2]!.finish()); await f.settle(3);
  await f.send('Clean'); await until(() => f.runs.length === 4);
  expect(f.runs[3]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  await act(async () => f.runs[3]!.finish());
});

it('keeps the next unbound draft out of an edit and restores unbound data from native history', async () => {
  const callback = vi.fn<Callback>(forwardData);
  const f = await fixture(callback);
  await act(async () => f.setData({ draft: 'original' }));
  await f.send('Original'); await f.settle(1);
  await act(async () => { f.setData({ draft: 'next' }); f.secondData({ nextOnly: true }); f.composer.setText('Next draft'); });
  const user = f.native.thread.getState().messages.find(message => message.role === 'user')!;
  await act(async () => {
    const edit = f.native.thread.getMessageById(user.id).composer;
    edit.beginEdit(); edit.setText('Edited original'); edit.send();
  });
  await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' }, 'standalone:test': { draft: 'original' } });
  expect(f.native.thread.composer.getState().text).toBe('Next draft');
  const history: ConversationLoadedThread = { messages: f.native.thread.getState().messages as unknown as ConversationLoadedThread['messages'] };
  await f.close();
  const restored = await fixture(forwardData, { history });
  await act(async () => restored.message('answer-A-1').reload()); await restored.settle(1);
  expect(restored.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' }, 'standalone:test': { draft: 'original' } });
});

it('keeps a retained useComposer handle bound to its original Thread', async () => {
  const f = await fixture(forwardData);
  const first = f.composer;
  await act(async () => f.native.threads.switchToThread('B'));
  await until(() => !f.native.thread.getState().isLoading);
  await act(async () => { first.setData({ background: 'A' }); first.setText('Draft in A'); });
  expect(f.native.thread.composer.getState().text).toBe('');
  await f.send('B'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  await act(async () => f.native.threads.switchToThread('A'));
  await until(() => !f.native.thread.getState().isLoading);
  expect(f.native.thread.composer.getState().text).toBe('Draft in A');
  await f.send('A'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toHaveProperty('standalone:test', { background: 'A' });
});

it('ignores run configuration writes from a handle whose Thread was deleted', async () => {
  const f = await fixture(forwardData);
  const first = f.composer;
  await act(async () => first.setRunConfig({ custom: { original: true } }));
  await act(async () => f.native.threads.switchToThread('B'));
  await until(() => !f.native.thread.getState().isLoading);
  await act(async () => f.native.threads.getItemById('A').delete());
  await act(async () => first.setRunConfig({ custom: { removed: true } }));
  expect(f.native.threads.getState().threadIds).not.toContain('A');
  expect(f.composer.getState().runConfig.custom).not.toHaveProperty('removed');
});


it('clears data when the native composer is reset, including an empty text draft', async () => {
  const f = await fixture(forwardData);
  await act(async () => f.setData({ removed: true }));
  await act(async () => { await f.native.thread.composer.reset(); });
  await f.send('After reset'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
});

it('keeps attachment submission data fixed while preserving data for the next draft', async () => {
  let release!: (attachment: CompleteAttachment) => void;
  const adapter: AttachmentAdapter = {
    accept: 'text/plain',
    async add({ file }) {
      return { id: 'upload', type: 'document', name: file.name, contentType: file.type, file,
        status: { type: 'requires-action', reason: 'composer-send' } };
    },
    async remove() {},
    send() {
      return new Promise(resolve => { release = resolve; });
    },
  };
  const f = await fixture(forwardData, { attachmentAdapter: adapter });
  await act(async () => { await f.native.thread.composer.addAttachment(new File(['file'], 'file.txt', { type: 'text/plain' })); });
  await act(async () => f.setData({ draft: 'upload' }));
  await f.send('Upload');
  await until(() => release !== undefined);
  await act(async () => { f.setData({ draft: 'next' }); f.composer.setText('Next'); });
  await act(async () => release({ id: 'upload', type: 'document', name: 'file.txt', contentType: 'text/plain',
    status: { type: 'complete' }, content: [{ type: 'file', data: 'ZmlsZQ==', mimeType: 'text/plain', filename: 'file.txt' }] }));
  await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toHaveProperty('standalone:test', { draft: 'upload' });
  expect(f.native.thread.composer.getState().text).toBe('Next');
  await f.send('Next'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toHaveProperty('standalone:test', { draft: 'next' });
});

it('restores a private reference to its public fallback when clearing its draft data', async () => {
  const f = await fixture(forwardData);
  const token = await f.select({ id: 'one' });
  await act(async () => { f.composer.setText(`${token} Question`); f.clearData(); });
  expect(f.native.thread.composer.getState().text).toBe(':user[Person]{name=business} Question');
  await f.send(f.native.thread.composer.getState().text); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  expect(JSON.stringify(f.runs[0]!.input)).not.toContain('agent-ui-selection-');
});

it('lets per-send configuration scopes restore themselves when Plugin data is present', async () => {
  const { withConversationSendOptions } = await import('../../runtime/src/compatibility/conversation-request-routing.js');
  const f = await fixture(forwardData);
  await act(async () => {
    f.setData({ id: 'one' });
    f.composer.setText('Scoped');
    const native = f.native.thread.composer;
    const original = native.getState().runConfig;
    const temporary = withConversationSendOptions(original, { ctx: { source: 'once' } });
    native.setRunConfig(temporary);
    native.send();
    if (native.getState().runConfig === temporary) native.setRunConfig(original);
  });
  await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host', source: 'once' }, 'standalone:test': { id: 'one' } });
  await f.send('Next'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
});


it('collects Plugin data without forwarding it until the final adapter maps it', async () => {
  const f = await fixture(undefined);
  await act(async () => {
    f.composer.setRunConfig({ custom: { keep: 'host', skillId: 'original' } });
    f.setData({ operation: 'research' });
  });
  await f.send('Collect only'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { keep: 'host', skillId: 'original', tenant: 'host' } });
  const { __agentUIComposerData: snapshot, ...business } = f.native.thread.composer.getState().runConfig.custom ?? {};
  expect(business).toEqual({ keep: 'host', skillId: 'original' });
  expect(snapshot).toBeDefined();
  f.update(({ request, pluginData }) => ({ ...request, forwardedProps: { business: pluginData } }));
  await act(async () => f.setData({ operation: 'report' }));
  await f.send('Map in Composer'); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toEqual({ business: { 'standalone:test': { operation: 'report' } } });
});

it('composes quote defaults with other data and excludes dismissed quotes on edit', async () => {
  const callback = vi.fn<Callback>(({ request }) => request);
  const f = await fixture(callback);
  const quote = { text: 'Passage\nSecond line', messageId: 'source' };
  const token = await f.select({ id: 'person' });
  await act(async () => {
    f.composer.setQuote(quote);
    f.secondData(quote, { quote });
  });
  await f.send(`${token} Question`); await f.settle(1);
  expect(f.runs[0]!.input.messages[0]!.content).toBe('> Passage\n> Second line\n\nQuestion');
  expect(callback.mock.calls[0]![0].pluginData['standalone:other']).toEqual(quote);
  const user = f.native.thread.getState().messages.find(message => message.role === 'user')!;
  await act(async () => {
    const edit = f.native.thread.getMessageById(user.id).composer;
    edit.beginEdit(); edit.setQuote(undefined); edit.setText('Edited'); edit.send();
  });
  await f.settle(2);
  expect(f.runs[1]!.input.messages[0]!.content).toBe('Edited');
  expect(callback.mock.calls[1]![0].pluginData).toEqual({});
});

it('releases only the setData snapshot that created the disposer', async () => {
  const f = await fixture(forwardData);
  let release!: () => void;
  await act(async () => {
    release = f.composer.setData({ old: true });
    f.composer.setData({ next: true });
    f.secondData('independent');
    release();
  });
  await f.send('Newest'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' }, 'standalone:test': { next: true }, 'standalone:other': 'independent' });
});

it('lets the final adapter combine independent Plugin payloads', async () => {
  const callback = vi.fn<Callback>(({ request, pluginData }) => ({ ...request, forwardedProps: { selected: pluginData } }));
  const f = await fixture(callback);
  await act(async () => {
    f.setData({ one: true });
    f.secondData({ two: true });
  });
  await f.send('Resolve'); await f.settle(1);
  expect(f.runs[0]!.input.forwardedProps).toEqual({ selected: { 'standalone:test': { one: true }, 'standalone:other': { two: true } } });
});

it('keeps selected and empty skills independent across submissions and later draft changes', async () => {
  const f = await fixture(defaultRequestAdapter, { hold: true, pluginId: 'skills' });
  const research = { id: 'research', label: 'Research' };
  const report = { id: 'report', label: 'Report' };
  await f.send('Without a skill'); await until(() => f.runs.length === 1);
  await act(async () => { f.composer.setData(research); });
  expect(f.runs[0]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host' } });
  expect(f.runs[0]!.input.messages[0]!.metadata).not.toHaveProperty('skill');
  await act(async () => f.runs[0]!.finish()); await f.settle(1);
  await f.send('Research'); await until(() => f.runs.length === 2);
  await act(async () => { f.composer.setData(report); f.composer.setText('Next draft'); });
  expect(f.runs[1]!.input.forwardedProps).toEqual({ ctx: { tenant: 'host', skill: research } });
  expect(f.runs[1]!.input.messages[0]!.metadata).toMatchObject({ skill: research });
  expect(readConversationSkillData(f.composer.getState().data['standalone:test'])).toEqual(report);
  await act(async () => f.runs[1]!.finish());
});

it('keeps the message skill for retry/edit and restores it from public history metadata', async () => {
  const f = await fixture(defaultRequestAdapter, { pluginId: 'skills' });
  const original = { id: 'research', label: 'Research' };
  await act(async () => { f.composer.setData(original); });
  await f.send('Original'); await f.settle(1);
  await act(async () => { f.composer.setData({ id: 'report', label: 'Next' }); });
  await act(async () => f.message('answer-A-0').reload()); await f.settle(2);
  expect(f.runs[1]!.input.forwardedProps).toHaveProperty('ctx.skill', original);
  const user = f.native.thread.getState().messages.find(message => message.role === 'user')!;
  await act(async () => {
    const edit = f.native.thread.getMessageById(user.id).composer;
    edit.beginEdit(); edit.setText('Edited'); edit.send();
  });
  await f.settle(3);
  expect(f.runs[2]!.input.forwardedProps).toHaveProperty('ctx.skill', original);
  expect(readConversationSkillData(f.composer.getState().data['standalone:test'])?.id).toBe('report');
  const messages = f.native.thread.getState().messages.map(message => message.role !== 'user' ? message : {
    ...message, metadata: { ...message.metadata, custom: { skill: original } },
  });
  await f.close();
  const restored = await fixture(defaultRequestAdapter, { pluginId: 'skills', history: { messages: messages as unknown as ConversationLoadedThread['messages'] } });
  const assistant = [...restored.native.thread.getState().messages].reverse().find(message => message.role === 'assistant')!;
  await act(async () => restored.native.thread.getMessageById(assistant.id).reload()); await restored.settle(1);
  expect(restored.runs[0]!.input.forwardedProps).toHaveProperty('ctx.skill', original);
});

it('reuses submitted business parameters for A2UI while keeping new composer drafts local', async () => {
  const f = await fixture(forwardData, { hold: true });
  try {
    await act(async () => f.setData({ selected: 'submitted' }));
    await f.send('Show status');
    await until(() => f.runs.length === 1);
    await act(async () => {
      f.runs[0]!.emit({ type: 'ACTIVITY_SNAPSHOT', messageId: 'status', activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: [
        { version: 'v0.9', createSurface: { surfaceId: 's' } },
        { version: 'v0.9', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: 'Ready' }] } },
      ] } });
      f.runs[0]!.finish();
    });
    await f.settle(1);
    await act(async () => { f.setData({ selected: 'draft' }); f.composer.setText('Unsent draft'); });
    await act(async () => f.action({ type: 'a2ui:action', name: 'continue', surfaceId: 's', sourceComponentId: 'root' }));
    await until(() => f.runs.length === 2);
    expect(f.runs[1]!.input.messages).toEqual([]);
    expect(f.runs[1]!.input.forwardedProps).toMatchObject({ 'standalone:test': { selected: 'submitted' },
      a2uiAction: { userAction: { name: 'continue' } } });
    expect(f.composer.text).toBe('Unsent draft');
    await act(async () => f.runs[1]!.finish());
    await f.settle(2);
  } finally { await f.close(); }
});
