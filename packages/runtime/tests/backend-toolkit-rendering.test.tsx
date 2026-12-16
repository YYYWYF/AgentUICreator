import { groupPartByType, MessagePrimitive, ThreadPrimitive, useAui, type AssistantRuntime } from '@assistant-ui/react';
import { HttpAgent, type RunAgentInput } from '@ag-ui/client';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { createElement, useState } from 'react';
import { expect, it } from 'vitest';
import { ConversationRuntimeProvider } from '../src/ConversationRuntimeProvider.js';
import { ConversationToolRendererContext } from '../src/conversation-support/tool-renderer-context.js';
import type { ConversationToolCallComponent, ConversationToolCallProps, ConversationToolkit } from '../src/plugin-api/conversation.js';
import { createEphemeralConversationThreadBinding } from '../src/threads/ephemeral-thread-binding.js';
import { withStreamedToolResults } from '../src/tools/streamed-tool-renderer.js';
import { createAssistantUiFrontendToolkit } from '../src/tools/assistant-ui-frontend-tool-adapter.js';
import { resolvePluginConversationToolkit } from '../src/ui/runtime/plugins/plugin-conversation-toolkit.js';
import type { AppUIRuntimeModel } from '../src/ui/framework/contracts/app-ui-runtime-model.js';
import { createPluginRegistry } from '../src/ui/runtime/plugins/PluginRegistry.js';
it.each(['a2ui:form', 'host-form'])('retains %s input when the toolkit is rebuilt', async toolCallId => {
  function Form({ toolCallId: id }: ConversationToolCallProps) {
    const [value, setValue] = useState('');
    return <input aria-label={id} value={value} onChange={event => setValue(event.target.value)} />;
  }
  const HostForm = (props: ConversationToolCallProps) => <Form {...props} />;
  const entry = { type: 'backend', display: 'standalone', render: Form } as const;
  const base = { present: { ...entry, render: HostForm } };
  const model: AppUIRuntimeModel = {
    root: { type: 'slot', id: 'root', slotId: 'main' },
    pluginInstances: { a2ui: { id: 'a2ui', pluginId: 'a2ui', enabled: true } },
  };
  const registry = createPluginRegistry([{
    manifest: { id: 'a2ui', name: 'A2UI', description: 'Test renderer', version: '1.0.0' },
    toolkit: { 'artifact:present:a2ui': entry }, Component: () => null,
  }]);
  const renderCard = (changeHost = false) => {
    const toolkit = resolvePluginConversationToolkit(model, registry, changeHost
      ? { present: { ...base.present, render: props => <HostForm {...props} /> } } : { ...base });
    const key = toolCallId.startsWith('a2ui:') ? 'artifact:present:a2ui' : 'present';
    const Render = withStreamedToolResults(createAssistantUiFrontendToolkit(undefined, toolkit))[key]?.render;
    if (!Render) throw new Error('Missing present renderer');
    return createElement(Render as unknown as ConversationToolCallComponent, {
      type: 'tool-call', toolName: 'present', toolCallId, args: {}, argsText: '', status: { type: 'complete' },
      addResult: () => {}, resume: () => {}, respondToApproval: async () => {},
    });
  };
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(renderCard()); });
  try {
    await act(async () => { tree.root.findByType('input').props.onChange({ target: { value: 'unsaved' } }); });
    await act(async () => { tree.update(renderCard(toolCallId.startsWith('a2ui:'))); });
    expect(tree.root.findByType('input').props.value).toBe('unsaved');
  } finally { await act(async () => tree.unmount()); }
});

it.each(['interrupt', 'command'] as const)('applies the Host %s renderer only to ordinary present calls', async type => {
  const Host = () => <output>Host renderer</output>;
  const Surface = ({ addResult }: ConversationToolCallProps) => <output>{addResult ? 'Surface props intact' : 'Host interaction leaked'}</output>;
  const toolkit = createAssistantUiFrontendToolkit(undefined, {
    present: { type: 'human', interaction: { type }, render: Host },
    'artifact:present:a2ui': { type: 'backend', display: 'standalone', render: Surface },
  });
  expect(toolkit.present?.render).not.toBe(Host);
  expect(toolkit['artifact:present:a2ui']?.render).toBe(Surface);
});

const groupBy = groupPartByType({ 'tool-call': ['group-tool'], 'standalone-tool-call': [] });
const cases = [
  { display: 'inline', custom: false },
  { display: 'standalone', custom: false },
  { display: 'standalone', custom: true },
] as const;

it.each(cases)('renders a $display backend tool (custom=$custom) without exposing a frontend executor', async ({ display, custom }) => {
  let runtime!: AssistantRuntime;
  let tree!: ReactTestRenderer;
  const requests: RunAgentInput[] = [];
  const DefaultUI = ({ result }: ConversationToolCallProps) => <output data-tool-view='default'>{JSON.stringify(result)}</output>;
  const CustomUI = ({ result }: ConversationToolCallProps) => <output data-tool-view='custom'>{JSON.stringify(result)}</output>;
  const toolkit = { bash: { type: 'backend', display, ...(custom ? { render: CustomUI } : {}) } } satisfies ConversationToolkit;
  const factory: NonNullable<Parameters<typeof ConversationRuntimeProvider>[0]['unstable_agentFactory']> = ({ threadId }) => new HttpAgent({
    url: 'https://example.test/agent', threadId,
    fetch: async (_url, init) => {
      const input = JSON.parse(String(init.body)) as RunAgentInput;
      requests.push(input);
      const run = { threadId: input.threadId, runId: input.runId };
      const events = [
        { type: 'RUN_STARTED', ...run },
        { type: 'TOOL_CALL_START', toolCallId: 'bash-1', toolCallName: 'bash', parentMessageId: 'answer' },
        { type: 'TOOL_CALL_ARGS', toolCallId: 'bash-1', delta: '{"command":"pwd"}' },
        { type: 'TOOL_CALL_END', toolCallId: 'bash-1' },
        { type: 'TOOL_CALL_RESULT', toolCallId: 'bash-1', messageId: 'result', role: 'tool', content: '{"output":"workspace"}' },
        { type: 'RUN_FINISHED', ...run },
      ];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
    },
  });
  function AssistantMessage() {
    return <MessagePrimitive.GroupedParts groupBy={groupBy}>{({ part, children }) => {
      if (part.type === 'group-tool') return <section data-tool-group=''>{children}</section>;
      return part.type === 'tool-call' ? part.toolUI : null;
    }}</MessagePrimitive.GroupedParts>;
  }
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime!();
    return <ThreadPrimitive.Messages components={{ AssistantMessage, UserMessage: () => null }} />;
  }
  async function until(predicate: () => boolean) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (predicate()) return;
      await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 5)); });
    }
    throw new Error('BACKEND_TOOL_UI_DID_NOT_SETTLE');
  }
  await act(async () => {
    tree = create(<ConversationToolRendererContext.Provider value={DefaultUI}>
      <ConversationRuntimeProvider toolkit={toolkit} threadBinding={createEphemeralConversationThreadBinding()} unstable_agentFactory={factory}>
        <Capture />
      </ConversationRuntimeProvider>
    </ConversationToolRendererContext.Provider>);
  });
  try {
    await until(() => !runtime.thread.getState().isLoading);
    await act(async () => runtime.thread.append('Run pwd'));
    await until(() => requests.length === 1 && !runtime.thread.getState().isRunning);
    const result = tree.root.findByProps({ 'data-tool-view': custom ? 'custom' : 'default' });
    expect(result.children.join('')).toBe('{"output":"workspace"}');
    const groups = tree.root.findAllByProps({ 'data-tool-group': '' });
    expect(groups).toHaveLength(display === 'inline' ? 1 : 0);
    expect(requests[0]?.tools).toEqual([]);
    expect(requests).toHaveLength(1);
  } finally { await act(async () => tree.unmount()); }
});
