// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AssistantRuntimeProvider,
  useAui,
  useAssistantDataUI,
  useAssistantToolUI,
  useLocalRuntime,
  type AssistantRuntime,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CanonicalConversationSurfacePlugin,
  ConversationThread,
  ConversationToolTimeline,
  useResponse,
  type ConversationResponseRuntime,
  type ConversationSurfacePluginProps,
} from '../src/public.js';
import { AgentUILocaleProvider } from '../src/locale.js';
import { ConversationRuntimeProvider, createEphemeralConversationThreadBinding } from '@za38.03/agent-ui-runtime';
import { ConversationComposerGuardProvider } from '@za38.03/agent-ui-runtime/plugin-api';

let root: Root;
let host: HTMLDivElement;
let runtime: AssistantRuntime;
let response: ConversationResponseRuntime;
const trigger = () => host.querySelector<HTMLButtonElement>('[data-slot="aui_turn-trigger"]');
const visible = (selector: string) =>
  Array.from(host.querySelectorAll(selector)).filter((el) => !el.closest('[hidden], [style*="display: none"]'));
const markdown = () => visible('[data-slot="agent-ui-markdown"]').map((el) => el.textContent);
const names = () => visible('[data-slot="assistant-message-name"]').map((el) => el.textContent);
const text = (value: string) => ({ type: 'text' as const, text: value });
const tool = {
  type: 'tool-call' as const,
  toolName: 'read_file',
  toolCallId: 'tool',
  args: {},
  argsText: '{}',
  result: 'ok',
};
const question: ThreadMessageLike = { role: 'user', content: 'Question', id: 'q' };
const answer = (id: string, speaker: string, content: ThreadMessageLike['content']): ThreadMessageLike => ({
  role: 'assistant',
  id,
  content,
  metadata: { custom: { speaker: { id: speaker, name: speaker } } },
});
function Footer() {
  response = useResponse();
  return <div data-testid="footer" />;
}
const Chart = () => <div data-testid="chart" />;
const BusinessCard = () => <button data-testid="card" />;
const Plan = () => <div data-testid="plan" />;
function Adapter() {
  useAssistantDataUI({ name: 'chart', render: Chart });
  useAssistantDataUI({ name: 'agui-activity/agent-plan', render: Plan });
  useAssistantToolUI({ toolName: 'product_card', display: 'standalone', render: BusinessCard });
  return <ConversationThread composer={null} components={{ AssistantResponseFooter: Footer }} />;
}
const Timeline = () => <ConversationToolTimeline />;
function TimelineAdapter() {
  return (
    <ConversationThread composer={null} components={{ AssistantResponseFooter: Footer, ToolTimeline: Timeline }} />
  );
}
function Host({
  history,
  enabled,
  awaiting = false,
  timeline = false,
  renderCollapseTrigger,
  run,
}: {
  history: ThreadMessageLike[];
  enabled?: boolean;
  awaiting?: boolean;
  timeline?: boolean;
  renderCollapseTrigger?: ConversationSurfacePluginProps['renderCollapseTrigger'];
  run?: Parameters<typeof useLocalRuntime>[0]['run'];
}) {
  runtime = useLocalRuntime({ run: run ?? (async () => ({ content: [] })) }, { initialMessages: history });
  return (
    <AgentUILocaleProvider locale="zh-CN">
      <AssistantRuntimeProvider runtime={runtime}>
        <ConversationComposerGuardProvider awaitingReply={awaiting}>
          <CanonicalConversationSurfacePlugin
            Adapter={timeline ? TimelineAdapter : Adapter}
            {...(enabled === undefined ? {} : { collapseOnFinish: enabled })}
            {...(renderCollapseTrigger && { renderCollapseTrigger })}
          />
        </ConversationComposerGuardProvider>
      </AssistantRuntimeProvider>
    </AgentUILocaleProvider>
  );
}
const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (scrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', scrollTo);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  vi.unstubAllGlobals();
});

it('folds only process parts in one historical message without remounting the text or changing response actions', async () => {
  const history = [question, answer('a', '开发', [text('检查'), tool, text('结论'), text('详情')])];
  await act(async () => root.render(<Host history={history} enabled />));
  expect(markdown()).toEqual(['结论', '详情']);
  expect(visible('[data-slot="aui_chain-of-thought"]')).toHaveLength(0);
  expect(trigger()?.textContent).toBe('已完成');
  const first = host.querySelector('[data-slot="agent-ui-markdown"]');
  await act(async () => trigger()!.click());
  expect(trigger()?.getAttribute('aria-expanded')).toBe('true');
  expect(trigger()?.textContent).toBe('已完成');
  expect(visible('[data-slot="agent-ui-markdown"]')[0]).toBe(first);
  expect(markdown()).toEqual(['检查', '结论', '详情']);
  expect(visible('[data-slot="aui_chain-of-thought"]')).toHaveLength(1);
  await act(async () => trigger()!.click());
  expect(markdown()).toEqual(['结论', '详情']);
  expect(response.getSnapshot().text).toBe('检查\n\n结论\n\n详情');
  expect(visible('[data-testid="footer"]')).toHaveLength(1);
});

it('replaces only the trigger, passes localized duration and toggles just the selected turn', async () => {
  const history: ThreadMessageLike[] = [
    question,
    {
      ...answer('first', '开发', [text('检查'), tool, text('结论')]),
      metadata: { timing: { streamStartTime: 1000, totalStreamTime: 6000, totalChunks: 2, toolCallCount: 1 } },
    },
    { ...question, id: 'next' },
    answer('second', '设计', [{ type: 'reasoning', text: '分析' }, text('建议')]),
    { ...question, id: 'plain' },
    answer('third', '设计', '直接回答'),
  ];
  const renderCollapseTrigger: ConversationSurfacePluginProps['renderCollapseTrigger'] = ({
    expanded,
    duration,
    toggle,
  }) => (
    <button type="button" data-testid="custom-trigger" aria-expanded={expanded} onClick={toggle}>
      {duration ?? '无耗时'}
    </button>
  );
  const buttons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid="custom-trigger"]'));
  await act(async () => root.render(<Host history={history} renderCollapseTrigger={renderCollapseTrigger} />));
  expect(buttons()).toHaveLength(0);
  await act(async () => root.render(<Host history={history} enabled renderCollapseTrigger={renderCollapseTrigger} />));
  expect(trigger()).toBeNull();
  expect(buttons().map((button) => button.textContent)).toEqual(['6 秒', '无耗时']);
  expect(markdown()).toEqual(['结论', '建议', '直接回答']);
  await act(async () => buttons()[0]!.click());
  expect(buttons().map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
  expect(markdown()).toEqual(['检查', '结论', '建议', '直接回答']);
  await act(async () => buttons()[0]!.click());
  expect(markdown()).toEqual(['结论', '建议', '直接回答']);
  expect(visible('[data-testid="footer"]')).toHaveLength(3);
});

it('folds a tool timeline as one process and restores its original controls on expand', async () => {
  const history = [
    question,
    answer('a', '开发', [text('检查'), tool, { ...tool, toolCallId: 'second' }, text('结论')]),
  ];
  await act(async () => root.render(<Host history={history} enabled timeline />));
  const timeline = host.querySelector('[data-slot="tool-timeline"]');
  expect(timeline).toBeTruthy();
  expect(visible('[data-slot="tool-timeline"] button')).toHaveLength(0);
  expect(markdown()).toEqual(['结论']);
  await act(async () => trigger()!.click());
  expect(visible('[data-slot="tool-timeline"]')).toEqual([timeline]);
  expect(visible('[data-slot="tool-timeline"] button').length).toBeGreaterThan(0);
  expect(visible('[data-testid="footer"]')).toHaveLength(1);
});

it('keeps deliverables and custom cards visible while hiding the plan and earlier text', async () => {
  const history = [
    question,
    answer('a', '开发', [
      text('查找资料'),
      { type: 'data', name: 'agui-activity/agent-plan', data: { steps: [] } },
      { ...tool, toolName: 'product_card' },
      text('结论'),
      { type: 'data', name: 'chart', data: { value: 1 } },
      { type: 'image', image: 'https://example.test/diagram.png' },
    ]),
  ];
  await act(async () => root.render(<Host history={history} enabled />));
  expect(markdown()).toEqual(['结论']);
  expect(visible('[data-testid="plan"]')).toHaveLength(0);
  expect(visible('[data-testid="chart"]')).toHaveLength(1);
  expect(visible('[data-testid="card"]')).toHaveLength(1);
  expect(visible('[data-slot="aui_assistant-message-image"]')).toHaveLength(1);
  await act(async () => trigger()!.click());
  expect(visible('[data-testid="plan"]')).toHaveLength(1);
});

it('keeps speaker boundaries and restores the correct repeated header when its predecessor is hidden', async () => {
  const history = [
    question,
    answer('a', '专家甲', '第一段'),
    answer('b', '专家乙', [text('第二段'), tool]),
    answer('c', '专家乙', '结论'),
    answer('d', '专家乙', '详情'),
  ];
  await act(async () => root.render(<Host history={history} enabled />));
  expect(markdown()).toEqual(['结论', '详情']);
  expect(names()).toEqual(['专家乙']);
  await act(async () => trigger()!.click());
  expect(names()).toEqual(['专家甲', '专家乙']);
  expect(markdown()).toEqual(['第一段', '第二段', '结论', '详情']);
  expect(response.getSnapshot().group.assistantMessageIds).toEqual(['a', 'b', 'c', 'd']);
});

it('keeps a single footer and open state per turn and distinguishes speakers without a tool boundary', async () => {
  const history = [
    question,
    answer('a', '开发', '检查'),
    answer('b', '设计', '结论'),
    { ...question, id: 'q2' },
    answer('c', '设计', [{ type: 'reasoning', text: '分析' }, text('详情')]),
  ];
  await act(async () => root.render(<Host history={history} enabled />));
  expect(markdown()).toEqual(['结论', '详情']);
  expect(visible('[data-testid="footer"]')).toHaveLength(2);
  await act(async () => trigger()!.click());
  expect(markdown()).toEqual(['检查', '结论', '详情']);
  expect(
    visible('[aria-expanded][data-slot="aui_turn-trigger"]').map((el) => el.getAttribute('aria-expanded')),
  ).toEqual(['true', 'false']);
});

it('leaves existing projects unchanged and never collapses a pending decision', async () => {
  const history = [question, answer('a', '开发', [text('检查'), tool, text('结果')])];
  await act(async () => root.render(<Host history={history} />));
  expect(trigger()).toBeNull();
  await act(async () => root.render(<Host history={history} enabled awaiting />));
  expect(trigger()).toBeNull();
  await act(async () => root.render(<Host history={history} enabled />));
  expect(trigger()).not.toBeNull();
  await act(async () => root.render(<Host history={history} enabled={false} />));
  expect(markdown()).toEqual(['检查', '结果']);
  expect(trigger()).toBeNull();
});

const unsafe: ThreadMessageLike[] = [
  answer('plain', '开发', '正常正文'),
  answer('no-answer', '开发', [text('准备查询'), tool]),
  { ...answer('commentary-only', '开发', [tool, text('查询中')]), metadata: { custom: { phase: 'commentary' } } },
  answer('failed-tool', '开发', [{ ...tool, isError: true }, text('失败')]),
  ...(['cancelled', 'error'] as const).map((reason) => ({
    ...answer(reason, '开发', [text('检查'), tool, text('部分内容')]),
    status: { type: 'incomplete' as const, reason },
  })),
  answer('pending', '开发', [
    text('检查'),
    {
      type: 'tool-call',
      toolCallId: 'approval',
      toolName: 'confirm',
      args: {},
      argsText: '{}',
      approval: { id: 'approve' },
    },
    text('待审批'),
  ]),
];
it.each(unsafe)('does not hide plain, unfinished, cancelled or failed output ($id)', async (message) => {
  await act(async () => root.render(<Host history={[question, message]} enabled />));
  expect(trigger()).toBeNull();
  expect(markdown().length).toBeGreaterThan(0);
});

it('uses explicit message boundaries for same-speaker history, without losing consecutive answer text', async () => {
  const history = [
    question,
    answer('progress', '开发', '检查一下'),
    {
      ...answer('result', '开发', [text('结果'), text('详情')]),
      metadata: { custom: { phase: 'final_answer', speaker: { id: '开发', name: '开发' } } },
    },
  ];
  await act(async () => root.render(<Host history={history} enabled />));
  expect(markdown()).toEqual(['结果', '详情']);
  expect(names()).toEqual(['开发']);
  await act(async () => trigger()!.click());
  expect(markdown()).toEqual(['检查一下', '结果', '详情']);
});

it.each(['finish', 'cancel', 'error'])(
  'folds on an AG-UI final_answer start before the first delta, then handles %s',
  async (end) => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    let ids!: { threadId: string; runId: string };
    function Capture() {
      runtime = useAui().threads.__internal_getAssistantRuntime!();
      return <Adapter />;
    }
    function emit(event: Record<string, unknown>) {
      stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    }
    function selectSpeaker(name: string) {
      emit({ type: 'CUSTOM', name: 'speaker-selected', value: {}, metadata: { speaker: { id: name, name } } });
    }
    async function until(ready: () => boolean) {
      await vi.waitFor(async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
        });
        expect(ready()).toBe(true);
      });
    }
    await act(async () =>
      root.render(
        <AgentUILocaleProvider locale="zh-CN">
          <ConversationRuntimeProvider
            endpoint="https://example.test/agent"
            threadBinding={createEphemeralConversationThreadBinding()}
            fetch={async (_, init) => {
              const { threadId, runId } = JSON.parse(String(init.body)) as typeof ids;
              ids = { threadId, runId };
              const body = new ReadableStream<Uint8Array>({
                start(controller) {
                  stream = controller;
                },
              });
              emit({ type: 'RUN_STARTED', ...ids });
              selectSpeaker('专家甲');
              emit({
                type: 'TEXT_MESSAGE_START',
                role: 'assistant',
                messageId: 'a',
                metadata: { phase: 'commentary' },
              });
              emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: '先检查' });
              emit({ type: 'TEXT_MESSAGE_END', messageId: 'a' });
              return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
            }}
          >
            <CanonicalConversationSurfacePlugin Adapter={Capture} collapseOnFinish />
          </ConversationRuntimeProvider>
        </AgentUILocaleProvider>,
      ),
    );
    await until(() => !runtime.thread.getState().isLoading);
    await act(async () => {
      runtime.thread.append('Question');
    });
    await until(() => markdown().includes('先检查'));
    expect(trigger()).toBeNull();
    expect(names()).toEqual(['专家甲']);
    await act(async () => {
      selectSpeaker('专家乙');
      emit({ type: 'TEXT_MESSAGE_START', role: 'assistant', messageId: 'b', metadata: { phase: 'final_answer' } });
    });
    await until(() => !!trigger());
    expect(markdown()).toEqual([]);
    expect(runtime.thread.getState().isRunning).toBe(true);
    await act(async () => emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'b', delta: '回答' }));
    await until(() => markdown().includes('回答'));
    expect(markdown()).toEqual(['回答']);
    expect(names()).toEqual(['专家乙']);
    expect(visible('[data-testid="footer"]')).toHaveLength(0);
    if (end !== 'finish') {
      await act(async () => {
        if (end === 'cancel') runtime.thread.cancelRun();
        else emit({ type: 'RUN_ERROR', message: 'Interrupted' });
        stream.close();
      });
      await until(() => !runtime.thread.getState().isRunning);
      expect(trigger()).toBeNull();
      expect(markdown()).toEqual(['先检查', '回答']);
      expect(names()).toEqual(['专家甲', '专家乙']);
      return;
    }
    await act(async () => trigger()!.click());
    await act(async () => {
      emit({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'b', delta: '完毕' });
      emit({ type: 'TEXT_MESSAGE_END', messageId: 'b' });
      emit({ type: 'RUN_FINISHED', ...ids });
      stream.close();
    });
    await until(() => !runtime.thread.getState().isRunning);
    expect(trigger()?.getAttribute('aria-expanded')).toBe('true');
    expect(markdown()).toEqual(['先检查', '回答完毕']);
    expect(names()).toEqual(['专家甲', '专家乙']);
    expect(visible('[data-testid="footer"]')).toHaveLength(1);
    expect(response.getSnapshot().text).toBe('先检查\n\n回答完毕');
  },
);

it('waits for completion across streaming gaps and leaves earlier turns expanded after the next send', async () => {
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  async function* run() {
    yield { content: [text('正在检查'), tool, text('生成中')] };
    await wait;
    yield { content: [text('正在检查'), tool, text('已完成')] };
  }
  await act(async () => root.render(<Host history={[]} enabled run={run} />));
  await act(async () => {
    runtime.thread.append('Question');
  });
  expect(markdown()).toEqual(['正在检查', '生成中']);
  expect(trigger()).toBeNull();
  await act(async () => {
    finish();
    await wait;
  });
  expect(markdown()).toEqual(['已完成']);
  await act(async () => trigger()!.click());
  await act(async () => {
    runtime.thread.append('Next');
  });
  expect(markdown()).toEqual(['正在检查', '已完成', '已完成']);
  expect(visible('[data-testid="footer"]')).toHaveLength(2);
});
