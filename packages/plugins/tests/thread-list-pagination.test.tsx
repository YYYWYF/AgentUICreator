// @vitest-environment jsdom
import { act, useRef, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThreadListPagination, type ThreadListLoadMoreMode, type ThreadListScrollGuard } from '../src/plugins/conversation-thread-list/adapters/presentation/list/thread-list-pagination.js';

const runtime = vi.hoisted(() => {
  const state = { threads: { hasMore: true, isLoading: false, isLoadingMore: false } };
  return { state, aui: { threads: { getState: () => state.threads, loadMore: vi.fn<() => Promise<void>>() } } };
});
vi.mock('@assistant-ui/react', () => ({
  useAui: () => runtime.aui,
  useAuiState: <T,>(selector: (state: typeof runtime.state) => T) => selector(runtime.state),
}));
vi.mock('../src/public.js', () => ({
  Button: ({ 'aria-busy': busy, ...props }: ComponentProps<'button'>) => <button aria-busy={busy} {...props} />,
  Skeleton: (props: ComponentProps<'div'>) => <div {...props} />,
  useLocale: () => ({ loadFailed: 'Failed', loading: 'Loading', retry: 'Retry', loadMore: 'Load more' }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const observers: TestObserver[] = [];
class TestObserver implements IntersectionObserver {
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly scrollMargin = '0px';
  readonly thresholds = [0];
  target: Element | undefined;
  disconnect = vi.fn();
  constructor(private readonly callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? '0px';
    observers.push(this);
  }
  observe(target: Element) { this.target = target; }
  unobserve() {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
  intersect(isIntersecting = true) {
    if (!this.target) throw new Error('No pagination target');
    const rect = this.target.getBoundingClientRect();
    this.callback([{
      time: 0, target: this.target, boundingClientRect: rect, intersectionRect: rect,
      rootBounds: null, intersectionRatio: isIntersecting ? 1 : 0, isIntersecting,
    }], this);
  }
}
let root: Root | undefined;
let activeGuard: ThreadListScrollGuard | undefined;
beforeEach(() => {
  observers.length = 0;
  runtime.state.threads = { hasMore: true, isLoading: false, isLoadingMore: false };
  runtime.aui.threads.loadMore.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('IntersectionObserver', TestObserver);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  activeGuard = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function List({ mode, error }: { mode?: ThreadListLoadMoreMode | undefined; error?: string | undefined }) {
  const scrollRoot = useRef<HTMLDivElement>(null);
  const scrollGuard = useRef<ThreadListScrollGuard>({ paused: false, readyForScroll: false, scrollTop: 0 });
  activeGuard = scrollGuard.current;
  return <><input aria-label='Search' /><div ref={scrollRoot} data-scroll-root>
    <ThreadListPagination mode={mode} error={error} scrollRoot={scrollRoot} scrollGuard={scrollGuard} />
  </div></>;
}
async function mount(mode?: ThreadListLoadMoreMode, error?: string) {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<List mode={mode} error={error} />));
  const scroller = host.querySelector<HTMLDivElement>('[data-scroll-root]')!;
  Object.defineProperties(scroller, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } });
  return { host, scroller, pause: () => {
    if (!activeGuard) throw new Error('Missing scroll guard');
    activeGuard.paused = true;
    activeGuard.readyForScroll = false;
    activeGuard.scrollTop = scroller.scrollTop;
  }, render: async (next?: ThreadListLoadMoreMode, failure?: string) => {
    await act(async () => root!.render(<List mode={next} error={failure} />));
  } };
}

it('defaults to manual loading and ignores scrolling outside the list', async () => {
  const { host } = await mount();
  window.dispatchEvent(new Event('scroll'));
  host.querySelector('[data-scroll-root]')!.dispatchEvent(new Event('scroll'));
  expect(observers).toHaveLength(0);
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it('observes only the list and prevents concurrent requests and stale callbacks after switching to manual', async () => {
  let finish: (() => void) | undefined;
  runtime.aui.threads.loadMore.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { host, render } = await mount('scroll');
  expect(host.querySelector('[data-slot="agent-ui-thread-list-load-more"]')).toBeNull();
  const observer = observers[0]!;
  expect(observer.root).toBe(host.querySelector('[data-scroll-root]'));
  expect(observer.rootMargin).toBe('0px 0px 80px 0px');
  await act(async () => observer.intersect(false));
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
  await act(async () => { observer.intersect(); observer.intersect(); });
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
  await act(async () => finish?.());
  await render('manual');
  expect(observer.disconnect).toHaveBeenCalledOnce();
  await act(async () => observer.intersect());
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it.each(['loading', 'loadingMore', 'exhausted', 'error'] as const)('does not automatically load while %s', async condition => {
  runtime.state.threads.isLoading = condition === 'loading';
  runtime.state.threads.isLoadingMore = condition === 'loadingMore';
  runtime.state.threads.hasMore = condition !== 'exhausted';
  await mount('scroll', condition === 'error' ? 'Unavailable' : undefined);
  expect(observers).toHaveLength(0);
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
});

it('stops automatic retries after a rejected request and lets the user retry', async () => {
  runtime.aui.threads.loadMore.mockRejectedValueOnce(new Error('Unavailable'));
  const { host } = await mount('scroll');
  const observer = observers[0]!;
  await act(async () => observer.intersect());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Failed');
  expect(host.querySelector('button')?.textContent).toBe('Retry');
  expect(observer.disconnect).toHaveBeenCalledOnce();
  await act(async () => observer.intersect());
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
  await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('disconnects when disabled and uses list scrolling without a load-more button when IntersectionObserver is unavailable', async () => {
  const first = await mount('scroll');
  await first.render('manual');
  expect(observers[0]!.disconnect).toHaveBeenCalledOnce();
  vi.stubGlobal('IntersectionObserver', undefined);
  await first.render('scroll');
  expect(first.host.querySelector('button')).toBeNull();
  await act(async () => {
    first.scroller.scrollTop = 800;
    first.scroller.dispatchEvent(new Event('scroll'));
  });
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it('ignores fold-induced intersections and scroll corrections until a new downward wheel gesture', async () => {
  const f = await mount('scroll');
  f.scroller.scrollTop = 600;
  f.pause();
  await act(async () => {
    f.scroller.scrollTop = 400;
    f.scroller.dispatchEvent(new Event('scroll'));
    observers[0]!.intersect();
    observers[0]!.intersect();
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
  });
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
  await act(async () => {
    f.scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    f.scroller.scrollTop = 750;
    f.scroller.dispatchEvent(new Event('scroll'));
  });
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it('keeps a folded list shorter than its viewport idle even on downward input', async () => {
  const f = await mount('scroll');
  Object.defineProperty(f.scroller, 'scrollHeight', { configurable: true, value: 100 });
  f.pause();
  await act(async () => {
    observers[0]!.intersect();
    f.scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    f.scroller.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
  expect(f.host.querySelector('button')).toBeNull();
});

it.each(['keyboard', 'touch', 'scrollbar'] as const)('resumes after folding on a new %s scroll', async input => {
  const f = await mount('scroll');
  f.pause();
  await act(async () => {
    if (input === 'keyboard') f.scroller.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    if (input === 'touch') {
      for (const [type, y] of [['touchstart', 200], ['touchmove', 150]] as const) {
        const event = new Event(type, { bubbles: true });
        Object.defineProperty(event, 'touches', { value: [{ clientY: y }] });
        f.scroller.dispatchEvent(event);
      }
    }
    if (input === 'scrollbar') f.scroller.dispatchEvent(new MouseEvent('pointerdown', { clientX: 0, bubbles: true }));
    f.scroller.scrollTop = 800;
    f.scroller.dispatchEvent(new Event('scroll'));
  });
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it('does not interpret activating a folding button with Space as scrolling', async () => {
  const f = await mount('scroll');
  f.scroller.scrollTop = 800;
  f.pause();
  const button = document.createElement('button');
  f.scroller.append(button);
  await act(async () => {
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    observers[0]!.intersect();
  });
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
});

it('allows an already-started request to finish without resuming loading after folding', async () => {
  let finish: (() => void) | undefined;
  runtime.aui.threads.loadMore.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const f = await mount('scroll');
  await act(async () => observers[0]!.intersect());
  f.pause();
  await act(async () => finish?.());
  await act(async () => observers[0]!.intersect());
  expect(runtime.aui.threads.loadMore).toHaveBeenCalledOnce();
});

it('shows two continuation placeholders only while fetching another page', async () => {
  runtime.state.threads.isLoadingMore = true;
  const f = await mount('scroll');
  expect(f.host.querySelectorAll('.conversation-thread-list-loading-bar')).toHaveLength(2);
  expect(f.host.querySelector('[role="status"]')?.textContent).toBe('');
  expect(f.host.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('Loading');
  expect(f.host.querySelector('.conversation-thread-list-loading svg')).toBeNull();
  expect(f.host.querySelector('button')).toBeNull();
  runtime.state.threads.isLoadingMore = false;
  await f.render('scroll');
  expect(f.host.querySelector('[role="status"]')).toBeNull();
});

it('stops queued observer and scroll callbacks as soon as the latest Runtime state has no next page', async () => {
  const f = await mount('scroll');
  const observer = observers[0]!;
  runtime.state.threads.hasMore = false;
  await act(async () => {
    observer.intersect();
    f.scroller.scrollTop = 800;
    f.scroller.dispatchEvent(new Event('scroll'));
  });
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
  await f.render('scroll');
  expect(f.host.querySelector('[data-slot="agent-ui-thread-list-pagination"]')).toBeNull();
  expect(observer.disconnect).toHaveBeenCalledOnce();
});

it.each(['manual', 'scroll'] as const)('hides all pagination UI when exhausted in %s mode, including stale loading/error state', async mode => {
  runtime.state.threads.hasMore = false;
  runtime.state.threads.isLoadingMore = true;
  const f = await mount(mode, 'Previous page error');
  expect(f.host.querySelector('[data-slot="agent-ui-thread-list-pagination"]')).toBeNull();
  expect(f.host.querySelector('.conversation-thread-list-loading')).toBeNull();
  expect(runtime.aui.threads.loadMore).not.toHaveBeenCalled();
});
