// @vitest-environment jsdom
import { createComposerInputController } from '../src/composer-data/input-controller.js';
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { AssistantRuntimeProvider, useLocalRuntime } from "@assistant-ui/react";
import { expect, it } from "vitest";
import { AgentUILocaleProvider, ConversationCanonicalComposer } from "../dist/index.js";
import { ConversationComposerLexicalInput } from "../dist/lexical.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it('exports only the unified Composer Hook from every public support entry', async () => {
  const entries = await Promise.all([
    import('../dist/index.js'), import('../dist/composer-support.js'), import('../dist/plugin-support.js'),
    import('../../runtime/dist/plugin-api/index.js'),
  ]);
  for (const entry of entries) for (const name of [
    'useComposerSkill', 'useComposerRequestAdapter', 'useConversationComposerRunConfig',
    'useConversationComposerAwaitingReply', 'useConversationComposerGuardState', 'useConversationComposerSendGuard',
  ]) expect(Object.hasOwn(entry, name), name).toBe(false);
  expect(entries[0].useComposer).toBe(entries[1].useComposer);
});

it('shares waiting state, snapshot subscriptions and protected submission with npm and source-owned Composers', async () => {
  const { ConversationComposerGuardProvider, AgentUIRoot, useComposer } = await import('../dist/index.js');
  const { ConversationComposerPlugin: NpmComposer } = await import('../dist/composer/index.js');
  const { ConversationComposerPlugin: SourceComposer } = await import('../dist/sources/takeover/composer/index');
  for (const Composer of [NpmComposer, SourceComposer]) {
    let composer!: import("@za38.03/agent-ui-plugins").ComposerController;
    let runs = 0;
    function Capture() {
      composer = useComposer();
      const awaitingReply = useComposer(state => state.awaitingReply);
      return <output>{String(awaitingReply)}</output>;
    }
    function Host({ awaitingReply }: { awaitingReply: boolean }) {
      const runtime = useLocalRuntime({ async *run() { runs++; yield { content: [{ type: 'text' as const, text: 'Done' }] }; } });
      return <AssistantRuntimeProvider runtime={runtime}><AgentUIRoot theme='violet'><AgentUILocaleProvider locale='en-US'>
        <ConversationComposerGuardProvider awaitingReply={awaitingReply} interruptKey='pending-question'>
          <Capture /><Composer renderSlot={(_name, fallback) => fallback} renderScopedSlot={(_name, _scope, fallback) => fallback} autoFocus={false} />
        </ConversationComposerGuardProvider>
      </AgentUILocaleProvider></AgentUIRoot></AssistantRuntimeProvider>;
    }
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    let unsubscribe = () => {};
    try {
      await act(async () => root.render(<Host awaitingReply={false} />));
      const first = composer;
      const notifications: boolean[] = [];
      unsubscribe = composer.subscribe(() => notifications.push(composer.getState().awaitingReply));
      await act(async () => composer.setText('Keep this draft'));
      await act(async () => root.render(<Host awaitingReply />));
      expect(composer).toBe(first);
      expect(container.querySelector('output')?.textContent).toBe('true');
      expect(composer.getState()).toMatchObject({ awaitingReply: true, interruptKey: 'pending-question' });
      expect(notifications).toContain(true);
      await act(async () => container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await act(async () => composer.send());
      expect(runs).toBe(0);
      expect(composer.text).toBe('Keep this draft');
      notifications.length = 0;
      await act(async () => root.render(<Host awaitingReply={false} />));
      expect(composer.awaitingReply).toBe(false);
      expect(composer.getState().interruptKey).toBe('');
      expect(notifications).toContain(false);
      await act(async () => composer.send());
      expect(runs).toBe(1);
    } finally { unsubscribe(); await act(async () => root.unmount()); container.remove(); }
  }
});

it("published Lexical uses the shared Composer host Context, including custom labels", async () => {
  function Host() {
    const runtime = useLocalRuntime({ async *run() { yield { content: [{ type: "text" as const, text: "done" }] }; } });
    return <AssistantRuntimeProvider runtime={runtime}>
      <AgentUILocaleProvider messages={{composer:{placeholder:"host-placeholder",input:"host-input"}}}><ConversationCanonicalComposer autoFocus={false} input={<ConversationComposerLexicalInput />} /></AgentUILocaleProvider>
    </AssistantRuntimeProvider>;
  }
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Host />));
    expect(container.querySelector('[contenteditable="true"]')?.getAttribute("aria-label")).toBe("host-input");
    expect(container.textContent).toContain("host-placeholder");
  } finally { await act(async () => root.unmount()); container.remove(); }
});

it("published Composer forwards application input and root props and preserves custom composition", async () => {
  const { ConversationComposerPlugin } = await import("../dist/composer/index.js");
  let runtime: ReturnType<typeof useLocalRuntime>;
  let runs = 0;
  let keys = 0;
  function Host() {
    runtime = useLocalRuntime({ async *run() { runs++; yield { content: [{ type: "text" as const, text: "done" }] }; } });
    return <AssistantRuntimeProvider runtime={runtime}>
      <ConversationComposerPlugin renderSlot={(_slot, fallback) => fallback} renderScopedSlot={() => null}
        aria-label={"custom-form"} beforeInput={<span data-testid="application-before">custom</span>}
        submitMode="ctrlEnter" inputProps={{ minRows: 2, maxRows: 8, placeholder: "custom-placeholder", "aria-label": "custom-input", onKeyDown: () => keys++ }} />
    </AssistantRuntimeProvider>;
  }
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Host />));
    expect(container.querySelector('form[aria-label="custom-form"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="application-before"]')).not.toBeNull();
    const input = container.querySelector('textarea[aria-label="custom-input"]')!;
    expect(input.getAttribute("placeholder")).toBe("custom-placeholder");
    await act(async () => runtime!.thread.composer.setText("application draft"));
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true})); });
    expect(runs).toBe(0);
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", ctrlKey:true, bubbles:true, cancelable:true})); });
    expect(runs).toBe(1); expect(keys).toBe(2);
  } finally { await act(async () => root.unmount()); container.remove(); }
});

it("published Lexical keeps legacy IME Enter out of submission while forwarding application key handlers", async () => {
  let runtime!: ReturnType<typeof useLocalRuntime>;
  let runs = 0, keys = 0, childMounts = 0, childCleanups = 0;
  function ApplicationChild() { useEffect(() => { childMounts++; return () => { childCleanups++; }; }, []); return null; }
  function Host() {
    runtime = useLocalRuntime({ async *run() { runs++; yield { content: [{ type: "text" as const, text: "done" }] }; } });
    return <AssistantRuntimeProvider runtime={runtime}><ConversationCanonicalComposer input={<ConversationComposerLexicalInput onKeyDown={() => keys++}><ApplicationChild /></ConversationComposerLexicalInput>} /></AssistantRuntimeProvider>;
  }
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Host />));
    expect(childMounts).toBe(1);
    await act(async () => runtime.thread.composer.setText("中文候选输入"));
    const input = container.querySelector('[contenteditable="true"]')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true })); });
    expect(runs).toBe(0); expect(keys).toBe(1); expect(runtime.thread.composer.getState().text).toBe("中文候选输入");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true })); });
    expect(runs).toBe(1); expect(keys).toBe(2);
  } finally { await act(async () => root.unmount()); expect(childCleanups).toBe(1); container.remove(); }
});

it('npm and source-owned Composers use the shared data port and forward the final requestAdapter', async () => {
  const { ConversationRuntimeProvider, createEphemeralConversationThreadBinding } = await import('@za38.03/agent-ui-runtime');
  const { useAui } = await import('@assistant-ui/react');
  const { HttpAgent } = await import('@ag-ui/client');
  const { useComposer } = await import('../dist/index.js');
  const { ConversationComposerPlugin: NpmComposer } = await import('../dist/composer/index.js');
  const { ConversationComposerPlugin: SourceComposer } = await import('../dist/sources/takeover/composer/index');
  for (const Composer of [NpmComposer, SourceComposer]) {
    const requests: import('@ag-ui/client').RunAgentInput[] = [];
    let native!: import('@assistant-ui/react').AssistantRuntime;
    let composer!: import("@za38.03/agent-ui-plugins").ComposerController;
    function Capture() { native = useAui().threads.__internal_getAssistantRuntime!(); composer = useComposer('test'); return null; }
    const container = document.createElement('div'); document.body.append(container);
    const root = createRoot(container);
    const binding = createEphemeralConversationThreadBinding();
    try {
      await act(async () => root.render(<ConversationRuntimeProvider inputControllerFactory={createComposerInputController} endpoint='http://example.test/agent' threadBinding={binding}
        ctx={{ tenant: 'host' }} unstable_agentFactory={() => new HttpAgent({ url: 'http://example.test/agent', fetch: async (_url, init) => {
          const input = JSON.parse(String(init.body)) as import('@ag-ui/client').RunAgentInput;
          requests.push(input);
          return new Response([{ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId },
            { type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId }].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
          { headers: { 'Content-Type': 'text/event-stream' } });
        } })}>
        <Capture /><Composer renderSlot={(_slot, fallback) => fallback} renderScopedSlot={() => null} autoFocus={false}
          requestAdapter={({ request, pluginData }) => ({ ...request, forwardedProps: { business: pluginData['standalone:test'] } })} />
      </ConversationRuntimeProvider>));
      for (let index = 0; index < 100 && native.thread.getState().isLoading; index++)
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      await act(async () => { composer.setData({ orderId: 'O-1' }); composer.setText('Question'); composer.send(); });
      for (let index = 0; index < 100 && (requests.length === 0 || native.thread.getState().isRunning); index++)
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.forwardedProps).toEqual({ business: { orderId: 'O-1' } });
      expect(requests[0]!.messages[0]!.content).toBe('Question');
      expect(JSON.stringify(requests[0])).not.toContain('__agentUI');
    } finally { await act(async () => root.unmount()); container.remove(); }
  }
});
