// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import { AgentUIRoot, AgentUILocaleProvider, type ConversationThreadListOptions } from "@za38.03/agent-ui-plugins";
import { ConversationRuntimeProvider } from "@za38.03/agent-ui-runtime";
import { CanonicalConversationThreadList } from "../src/plugins/conversation-thread-list/adapters/presentation/conversation-thread-list.js";
import { createConversationService } from "../src/plugins/conversation-service/adapters/presentation/service.js";
import { createEmptyConversationDataSource } from "../src/plugins/conversation-service/adapters/presentation/data-source.js";
import { createConversationServiceThreadBinding } from "../src/plugins/conversation-service/adapters/presentation/thread-binding.js";
import type { ConversationSummary } from "../src/plugins/conversation-service/adapters/presentation/contract.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let dispose: (() => void) | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  dispose?.();
  root = undefined;
  dispose = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function until(predicate: () => boolean) {
  for (let index = 0; index < 100 && !predicate(); index++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(predicate()).toBe(true);
}

async function fixture(records: ConversationSummary[], locale: "en-US" | "zh-CN" = "en-US", props: ComponentProps<typeof CanonicalConversationThreadList> = {}) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const service = createConversationService({
    dataSource: {
      ...createEmptyConversationDataSource(),
      list: async () => records,
      get: async id => ({ id, title: records.find(item => item.id === id)!.title, history: { format: "langchain", messages: [] } }),
    },
  });
  const binding = createConversationServiceThreadBinding(undefined, records[0]!.id);
  const detach = binding.attachConversationService(service);
  dispose = () => { detach(); service.dispose(); };
  await service.refresh();
  let runtime: AssistantRuntime | undefined;
  function Capture() {
    runtime = useAui().threads.__internal_getAssistantRuntime?.();
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <ConversationRuntimeProvider endpoint="http://example.test/agent" threadBinding={binding}>
      <AgentUIRoot theme="light"><AgentUILocaleProvider locale={locale}>
        <Capture /><CanonicalConversationThreadList {...props} />
      </AgentUILocaleProvider></AgentUIRoot>
    </ConversationRuntimeProvider>,
  ));
  await until(() => !!runtime && host.textContent!.includes(records[0]!.title));
  return {
    host, service, binding,
    get runtime() {
      if (!runtime) throw new Error("Missing test runtime");
      return runtime;
    },
    labels: () => [...host.querySelectorAll('[data-slot="aui_thread-list-group-label"]')].map(node => node.textContent),
  };
}

// Calendar arithmetic covers local-day boundaries, including DST; timestamps
// cross the service/Runtime boundary as ISO instants, independent of OS locale.
function daysAgo(days: number) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12).toISOString();
}

it.each(["en-US", "zh-CN"] as const)("%s orders local-day groups from newest to oldest and refreshes metadata", async locale => {
  const records: ConversationSummary[] = [
    { id: "older", title: "Older conversation", updatedAt: daysAgo(3) },
    { id: "yesterday", title: "Yesterday conversation", updatedAt: daysAgo(1) },
    { id: "today", title: "Today conversation", updatedAt: daysAgo(0) },
  ];
  const f = await fixture(records, locale);
  const labels = locale === "zh-CN" ? ["今天", "昨天", "更早"] : ["Today", "Yesterday", "Earlier"];
  expect(f.labels()).toEqual(labels);
  const list = f.host.querySelector('[data-slot="aui_thread-list-items"]')!;
  expect([...list.children].map(node => node.querySelector('[data-slot="aui_thread-list-item-trigger"]')?.textContent ?? node.textContent)).toEqual([
    labels[0], "Today conversation", labels[1], "Yesterday conversation", labels[2], "Older conversation",
  ]);
  expect(f.runtime.threads.getItemById("yesterday").getState().lastMessageAt).toEqual(new Date(daysAgo(1)));

  records[1] = { ...records[1]!, updatedAt: daysAgo(0) };
  await act(async () => { await f.service.refresh(); });
  await until(() => f.labels().length === 2);
  expect(f.labels()).toEqual([labels[0], labels[2]]);
  expect([...f.host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')].map(node => node.textContent))
    .toEqual(["Yesterday conversation", "Today conversation", "Older conversation"]);
  expect(f.runtime.threads.getItemById("yesterday").getState().lastMessageAt).toEqual(new Date(daysAgo(0)));
});

it("merges interleaved date groups, leading with undated rows and retaining backend order within groups", async () => {
  const errors = vi.spyOn(console, "error");
  const records: ConversationSummary[] = [
    { id: "old", title: "Old first", updatedAt: daysAgo(3) },
    { id: "today-a", title: "Today second", updatedAt: daysAgo(0), group: "work" },
    { id: "yesterday", title: "Yesterday third", updatedAt: daysAgo(1) },
    { id: "today-b", title: "Today fourth", updatedAt: daysAgo(0) },
    { id: "missing", title: "Missing fifth" },
    { id: "invalid", title: "Invalid sixth", updatedAt: "invalid" },
  ];
  const f = await fixture(records);
  expect([...f.host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')].map(node => node.textContent))
    .toEqual(["Missing fifth", "Invalid sixth", "Today second", "Today fourth", "Yesterday third", "Old first"]);
  expect(f.labels()).toEqual(["Today", "Yesterday", "Earlier"]);
  const search = f.host.querySelector<HTMLInputElement>('[data-slot="aui_thread-list-search"] input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(search, "Today");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect([...f.host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')].map(node => node.textContent))
    .toEqual(["Today second", "Today fourth"]);
  expect(errors.mock.calls.some(([message]) => typeof message === "string" && message.includes("same key"))).toBe(false);
});

it("keeps a local new conversation ahead of persisted history after reload", async () => {
  const f = await fixture([
    { id: "old", title: "Earlier history", updatedAt: daysAgo(3) },
    { id: "today", title: "Today history", updatedAt: daysAgo(0) },
  ]);
  await act(async () => {
    await f.runtime.threads.switchToNewThread();
    await f.runtime.threads.mainItem.initialize();
    await f.runtime.threads.reload();
  });
  expect(f.labels()).toEqual(["Today", "Earlier"]);
  expect([...f.host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')].map(node => node.textContent))
    .toEqual(["New Chat", "Today history", "Earlier history"]);
});

it("keeps missing or invalid timestamps ungrouped and preserves valid archived timestamps", async () => {
  const f = await fixture([
    { id: "missing", title: "Missing timestamp" },
    { id: "invalid", title: "Invalid timestamp", updatedAt: "not-a-date" },
    { id: "archived", title: "Archived conversation", status: "archived", updatedAt: "2026-11-15T00:30:00+08:00" },
  ]);
  expect(f.labels()).toEqual([]);
  expect(f.runtime.threads.getItemById("missing").getState().lastMessageAt).toBeUndefined();
  expect(f.runtime.threads.getItemById("invalid").getState().lastMessageAt).toBeUndefined();
  expect(f.runtime.threads.getItemById("archived").getState().lastMessageAt?.toISOString()).toBe("2026-11-14T16:30:00.000Z");
  const snapshot = f.binding.getThreadListSnapshot();
  await act(async () => { await f.service.refresh(); });
  expect(f.binding.getThreadListSnapshot()).toEqual(snapshot);
});

const titlesIn = (host: Element) => [...host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')]
  .map(node => node.textContent);

it('customizes natural-day buckets, headings and order without changing runtime identity or navigation', async () => {
  const groupBy = vi.fn<NonNullable<ConversationThreadListOptions['groupBy']>>((item, { now }) => {
    const time = item.lastMessageAt?.getTime();
    const start = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
    if (time === undefined || !Number.isFinite(time) || time >= start(0)) return 'today';
    if (time >= start(6)) return '7days';
    if (time >= start(29)) return '30days';
    return 'earlier';
  });
  const navigate = vi.fn();
  const records: ConversationSummary[] = [
    { id: 'old', title: 'Old', updatedAt: daysAgo(30) },
    { id: 'month', title: 'Month', updatedAt: daysAgo(29) },
    { id: 'week', title: 'Week', updatedAt: daysAgo(6) },
    { id: 'today', title: 'Today row', updatedAt: daysAgo(0) },
    { id: 'day7', title: 'Day seven', updatedAt: daysAgo(7) },
    { id: 'missing', title: 'Missing' },
    { id: 'invalid', title: 'Invalid', updatedAt: 'invalid' },
    { id: 'archived', title: 'Archived', status: 'archived', updatedAt: daysAgo(1) },
    { id: 'disabled', title: 'Disabled', disabled: true, updatedAt: daysAgo(0) },
  ];
  const f = await fixture(records, 'en-US', {
    groupBy,
    groups: [
      { id: 'today', label: 'Today' }, { id: '7days', label: 'Week' },
      { id: '30days', label: 'Month' }, { id: 'earlier', label: 'Earlier' },
      { id: 'empty', label: 'Empty' },
    ],
    itemProps: { onNavigate: navigate, actions: {} },
  });
  expect(f.labels()).toEqual(['Today', 'Week', 'Month', 'Earlier']);
  expect(titlesIn(f.host)).toEqual(['Today row', 'Missing', 'Invalid', 'Disabled', 'Week', 'Month', 'Day seven', 'Old', 'Archived']);
  expect(f.runtime.threads.getState().threadIds).toEqual(records.filter(item => item.status !== 'archived').map(item => item.id));
  expect(groupBy.mock.calls.every(([item]) => item.id !== 'archived')).toBe(true);
  expect(groupBy.mock.calls[0]![1].now.getHours()).toBe(0);
  expect(f.host.querySelector('[inert]')?.textContent).toContain('Disabled');
  expect(f.host.querySelector('[data-slot="aui_thread-list-item-more"]')).toBeNull();
  const target = [...f.host.querySelectorAll<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')]
    .find(node => node.textContent === 'Month')!;
  await act(async () => { target.click(); });
  await until(() => f.runtime.threads.mainItem.getState().remoteId === 'month');
  expect(navigate).toHaveBeenCalledOnce();
  // The new rules did not replace the native search or archive section.
  const search = f.host.querySelector<HTMLInputElement>('[data-slot="aui_thread-list-search"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Week');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(titlesIn(f.host)).toEqual(['Week']);
  expect(f.labels()).toEqual(['Week']);
});

it('sorts inside the default date groups and archive, retaining original indices and tie order', async () => {
  const f = await fixture([
    { id: 'z', title: 'Z today', updatedAt: daysAgo(0) },
    { id: 'a', title: 'A today', updatedAt: daysAgo(0) },
    { id: 'old', title: 'A older', updatedAt: daysAgo(4) },
    { id: 'tie-a', title: 'Tie', updatedAt: daysAgo(0) },
    { id: 'tie-b', title: 'Tie', updatedAt: daysAgo(0) },
    { id: 'archive-z', title: 'Z archived', status: 'archived' },
    { id: 'archive-a', title: 'A archived', status: 'archived' },
  ], 'en-US', { sortCompare: (a, b) => (a.title ?? '').localeCompare(b.title ?? '') });
  expect(f.labels()).toEqual(['Today', 'Earlier']);
  expect(titlesIn(f.host)).toEqual(['A today', 'Tie', 'Tie', 'Z today', 'A older', 'A archived', 'Z archived']);
  const rows = f.host.querySelector('[data-slot="aui_thread-list-items"]')!.querySelectorAll('[data-slot="aui_thread-list-item"]');
  const trigger = rows[1]!.querySelector<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')!;
  await act(async () => { trigger.click(); });
  await until(() => f.runtime.threads.mainItem.getState().remoteId === 'tie-a');
});

it('supports business groups without dates and appends undeclared groups without dropping records', async () => {
  const f = await fixture([
    { id: 'other', title: 'Other first' },
    { id: 'work-z', title: 'Z work', group: 'work' },
    { id: 'work-a', title: 'A work', group: 'work' },
  ], 'en-US', {
    groupBy: item => typeof item.custom?.group === 'string' ? item.custom.group : 'other',
    groups: [{ id: 'work', label: 'Work' }],
  });
  expect(f.labels()).toEqual(['Work', 'other']);
  expect(titlesIn(f.host)).toEqual(['Z work', 'A work', 'Other first']);
});

it('sorts an undated ungrouped list while preserving an existing renderList wrapper', async () => {
  const f = await fixture([
    { id: 'z', title: 'Z' }, { id: 'a', title: 'A' },
  ], 'en-US', {
    sortCompare: (a, b) => (a.title ?? '').localeCompare(b.title ?? ''),
    renderList: defaultList => <div data-project-list>{defaultList}</div>,
  });
  expect(f.labels()).toEqual([]);
  expect(titlesIn(f.host.querySelector('[data-project-list]')!)).toEqual(['A', 'Z']);
});

it('recomputes custom date grouping when the local day changes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 2, 23, 59, 59));
  const timers = vi.spyOn(window, 'setTimeout');
  const f = await fixture([{ id: 'today', title: 'Dated row', updatedAt: daysAgo(0) }], 'en-US', {
    groupBy: (item, { now }) => item.lastMessageAt!.getTime() >= now.getTime() ? 'today' : 'earlier',
  });
  expect(f.labels()).toEqual(['today']);
  const timerIndex = timers.mock.calls.findIndex(([, delay]) => delay === 1000);
  expect(timerIndex).toBeGreaterThanOrEqual(0);
  const callback = timers.mock.calls[timerIndex]![0];
  window.clearTimeout(timers.mock.results[timerIndex]!.value as number);
  vi.setSystemTime(new Date(2026, 11, 3));
  await act(async () => { if (typeof callback === 'function') callback(); });
  expect(f.labels()).toEqual(['earlier']);
});
