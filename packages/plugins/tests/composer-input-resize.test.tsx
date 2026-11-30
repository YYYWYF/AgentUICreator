// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type AssistantRuntime,
} from '@assistant-ui/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComposerInputHostContext } from '../src/internal/composer-input-host-context';
import { ComposerTextareaInput } from '../src/plugins/composer/adapters/presentation/textarea';
import { ConversationComposerTextareaInput as NpmInput } from '../dist/public.js';
import { ComposerTextareaInput as PortableInput } from '../dist/sources/takeover/composer/adapters/textarea';

const inputs = [
  { name: 'source', Input: ComposerTextareaInput },
  { name: 'npm', Input: NpmInput },
  { name: 'portable', Input: PortableInput },
];

let root: Root | undefined;
let runtime: AssistantRuntime;
let resizeCallback: ResizeObserverCallback;
let resizeObserver: ResizeObserver;
const observe = vi.fn();
const disconnect = vi.fn();
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      resizeCallback = callback;
      resizeObserver = this;
    }
    observe = observe;
    unobserve() {}
    disconnect = disconnect;
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  // JSDOM has no layout. Model wrapping in the upstream measurement textarea:
  // 14px characters, 22px lines, 20px horizontal and 8px vertical padding.
  vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLTextAreaElement) {
    const columns = Math.max(1, Math.floor((parseFloat(this.style.width) - 20) / 14));
    return Math.max(1, Math.ceil(this.value.length / columns)) * 22 + 8;
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  frames.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mount(Input: typeof ComposerTextareaInput) {
  const inputRef = createRef<HTMLTextAreaElement>();
  const onHeightChange = vi.fn();
  function Host() {
    runtime = useLocalRuntime({ async *run() {} });
    return <AssistantRuntimeProvider runtime={runtime}>
      <ComposerInputHostContext.Provider value={{
        variant: 'primary', placeholder: 'Input', inputAriaLabel: 'Input', autoFocus: false,
      }}>
        <Input ref={inputRef} onHeightChange={onHeightChange} style={{
          width: '480px', boxSizing: 'border-box', padding: '4px 10px',
          border: 0, fontSize: '14px', lineHeight: '22px',
        }} />
      </ComposerInputHostContext.Provider>
    </AssistantRuntimeProvider>;
  }
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<Host />));
  return { container, input: container.querySelector('textarea')!, inputRef, onHeightChange };
}

async function notifyWidth(input: HTMLTextAreaElement, width: number, height = 30) {
  await act(async () => resizeCallback([{
    target: input, contentRect: new DOMRect(0, 0, width, height),
    borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
  }], resizeObserver));
}

async function flushFrames() {
  await act(async () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  });
}

it.each(inputs)('$name restores the input height after collapse without replacing the draft, focus or selection', async ({ Input }) => {
  const { container, input, inputRef, onHeightChange } = await mount(Input);
  await notifyWidth(input, 460);
  await flushFrames();
  await act(async () => runtime.thread.composer.setText('查询xx（RE编号）的申请进度'));
  expect(input.style.height).toBe('30px');

  input.style.width = '20px';
  await act(async () => runtime.thread.composer.setText('查询xx（RE编号）的申请进度 '));
  expect(input.style.height).toBe('360px');
  await notifyWidth(input, 0);
  expect(frames.size).toBe(0);

  input.style.width = '480px';
  input.focus();
  input.setSelectionRange(2, 4);
  const windowResize = vi.fn();
  window.addEventListener('resize', windowResize);
  try {
    await notifyWidth(input, 460);
    await flushFrames();
    expect(input.style.height).toBe('30px');
    expect(input.style.getPropertyPriority('height')).toBe('important');
    expect(container.querySelector('textarea')).toBe(input);
    expect(inputRef.current).toBe(input);
    expect(input.value).toBe('查询xx（RE编号）的申请进度 ');
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4]);
    expect(onHeightChange).toHaveBeenLastCalledWith(30, { rowHeight: 22 });
    expect(windowResize).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('resize', windowResize);
  }
});

it.each(inputs)('$name settles height notifications and measures ordinary width changes', async ({ Input }) => {
  const { input, onHeightChange } = await mount(Input);
  await notifyWidth(input, 460);
  await flushFrames();
  await act(async () => runtime.thread.composer.setText('查询xx（RE编号）的申请进度'));
  onHeightChange.mockClear();
  await notifyWidth(input, 460, 338);
  await flushFrames();
  expect(input.style.height).toBe('30px');
  expect(frames.size).toBe(0);
  expect(onHeightChange).not.toHaveBeenCalled();

  input.style.width = '34px';
  await notifyWidth(input, 14);
  await flushFrames();
  expect(input.style.height).toBe('338px');
  input.style.width = '480px';
  await notifyWidth(input, 460);
  await flushFrames();
  expect(input.style.height).toBe('30px');
});

it.each(inputs)('$name recovers when a rapid reopen skips the intermediate width notification', async ({ Input }) => {
  const { input } = await mount(Input);
  await notifyWidth(input, 460);
  await flushFrames();
  input.style.width = '20px';
  await act(async () => runtime.thread.composer.setText('查询xx（RE编号）的申请进度'));
  expect(input.style.height).toBe('338px');

  input.style.width = '480px';
  // ResizeObserver sees the original width and the new, incorrect height.
  await notifyWidth(input, 460, 338);
  await flushFrames();
  expect(input.style.height).toBe('30px');
});

it.each(inputs)('$name disconnects and cancels a pending measurement when the input unmounts', async ({ Input }) => {
  const { input, inputRef } = await mount(Input);
  expect(observe).toHaveBeenCalledWith(input);
  await notifyWidth(input, 460);
  expect(frames.size).toBe(1);
  await act(async () => root!.unmount());
  root = undefined;
  expect(disconnect).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
  expect(inputRef.current).toBeNull();
});
