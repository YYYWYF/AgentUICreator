// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import { AgentUIRoot, AgentUILocaleProvider, ConversationThreadListItem, type ConversationThreadListOptions } from "@za38.03/agent-ui-plugins";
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
  const archive = vi.fn(async (_id: string) => {});
  const unarchive = vi.fn(async (_id: string) => {});
  const service = createConversationService({
    dataSource: {
      ...createEmptyConversationDataSource(),
      list: async () => records,
      get: async id => ({ id, title: records.find(item => item.id === id)!.title, history: { format: "langchain", messages: [] } }),
      archive,
      unarchive,
    },
  });
  const binding = createConversationServiceThreadBinding(undefined, records[0]?.id);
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
  await until(() => !!runtime && !runtime.threads.getState().isLoading && (records.length === 0 || host.textContent!.includes(records[0]!.title)));
  return {
    host, service, binding, archive, unarchive,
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

it.each(["en-US", "zh-CN"] as const)("%s shows the empty-history placeholder without listing the initial draft", async locale => {
  const f = await fixture([], locale);
  expect(f.runtime.threads.getState().threadIds).toEqual([]);
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty-title"]')?.textContent).toBe(locale === "zh-CN" ? "暂无会话" : "No conversations yet");
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty-hint"]')).toBeNull();
  expect(f.host.querySelector('[data-slot="aui_thread-list-item"]')).toBeNull();
  expect(f.host.querySelector('[data-slot="aui_thread-list-search"]')).not.toBeNull();
});

it.each([false, { search: false }] as const)("only hides empty-history search when externally disabled: %j", async options => {
  const f = await fixture([], "zh-CN", { options });
  expect(f.host.querySelector('[data-slot="aui_thread-list-search"]')).toBeNull();
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty-title"]')?.textContent).toBe("暂无会话");
});

it("keeps search feedback separate from the empty-history title", async () => {
  const f = await fixture([{ id: "saved", title: "Saved conversation" }], "zh-CN");
  const search = f.host.querySelector<HTMLInputElement>('[data-slot="aui_thread-list-search"] input')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(search, "missing");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty"]')?.textContent).toBe("没有找到会话");
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty-title"]')).toBeNull();
});

it("shows loading instead of an empty-history placeholder while the service is loading", async () => {
  const f = await fixture([], "zh-CN", { snapshot: { listStatus: "loading" } });
  expect(f.host.querySelector('[data-slot="aui_thread-list-empty"]')).toBeNull();
  expect(f.host.querySelector('[data-slot="aui_thread-list-skeleton"]')).not.toBeNull();
});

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
  expect([...list.querySelectorAll('[data-slot="aui_thread-list-group-label"], [data-slot="aui_thread-list-item-trigger"]')].map(node => node.textContent)).toEqual([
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

it.each(["en-US", "zh-CN"] as const)("%s collapses each date group independently without navigating or reloading history", async locale => {
  const f = await fixture([
    { id: "today", title: "Today conversation", updatedAt: daysAgo(0) },
    { id: "yesterday", title: "Yesterday conversation", updatedAt: daysAgo(1) },
    { id: "older", title: "Older conversation", updatedAt: daysAgo(3) },
  ], locale);
  const triggers = [...f.host.querySelectorAll<HTMLButtonElement>('[data-slot="aui_thread-list-group-label"]')];
  const groups = [...f.host.querySelectorAll('[data-slot="aui_thread-list-group"]')];
  const activeId = f.runtime.threads.getState().mainThreadId;
  const refresh = vi.spyOn(f.service, 'refresh');
  expect(triggers.map(trigger => trigger.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true']);
  expect(triggers.every(trigger => trigger.getAttribute('aria-controls') === trigger.nextElementSibling?.id)).toBe(true);

  await act(async () => { triggers[0]!.click(); triggers[2]!.click(); });
  expect(triggers.map(trigger => trigger.getAttribute('aria-expanded'))).toEqual(['false', 'true', 'false']);
  expect(groups[0]!.querySelector('[data-slot="aui_thread-list-item-trigger"]')).toBeNull();
  expect(groups[1]!.textContent).toContain('Yesterday conversation');
  expect(groups[2]!.querySelector('[data-slot="aui_thread-list-item-trigger"]')).toBeNull();

  await act(async () => { triggers[0]!.click(); });
  expect(groups[0]!.textContent).toContain('Today conversation');
  expect(triggers[2]!.getAttribute('aria-expanded')).toBe('false');
  expect(f.runtime.threads.getState().mainThreadId).toBe(activeId);
  expect(f.runtime.threads.getState().threadIds).toEqual(['today', 'yesterday', 'older']);
  expect(refresh).not.toHaveBeenCalled();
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
  const onSelect = vi.fn();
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
    options: { rename: false, archive: { list: true, archive: false, unarchive: false }, delete: false },
    onSelect,
  });
  expect(f.labels()).toEqual(['Today', 'Week', 'Month', 'Earlier']);
  expect(titlesIn(f.host)).toEqual(['Today row', 'Missing', 'Invalid', 'Disabled', 'Week', 'Month', 'Day seven', 'Old', 'Archived']);
  expect(f.runtime.threads.getState().threadIds).toEqual(records.filter(item => item.status !== 'archived').map(item => item.id));
  expect(groupBy.mock.calls.every(([item]) => item.id !== 'archived')).toBe(true);
  expect(groupBy.mock.calls[0]![1].now.getHours()).toBe(0);
  expect(f.host.querySelector('[inert]')?.textContent).toContain('Disabled');
  expect(f.host.querySelector('[data-slot="agent-ui-thread-action-more"]')).toBeNull();
  const target = [...f.host.querySelectorAll<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')]
    .find(node => node.textContent === 'Month')!;
  await act(async () => { target.click(); });
  await until(() => f.runtime.threads.mainItem.getState().remoteId === 'month');
  expect(onSelect).toHaveBeenCalledOnce();
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'month', title: 'Month' }));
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
  ], 'en-US', { options: { archive: { list: true } }, sortCompare: (a, b) => (a.title ?? '').localeCompare(b.title ?? '') });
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
  const work = f.host.querySelector<HTMLButtonElement>('[data-slot="aui_thread-list-group-label"]')!;
  await act(async () => { work.click(); });
  expect(work.getAttribute('aria-expanded')).toBe('false');
  expect(titlesIn(f.host)).toEqual(['Other first']);
  await act(async () => { work.click(); });
  expect(titlesIn(f.host)).toEqual(['Z work', 'A work', 'Other first']);
});

it('sorts an undated ungrouped list', async () => {
  const f = await fixture([
    { id: 'z', title: 'Z' },
    { id: 'a', title: 'A' },
  ], 'en-US', {
    sortCompare: (a, b) => (a.title ?? '').localeCompare(b.title ?? ''),
  });
  expect(f.labels()).toEqual([]);
  expect(titlesIn(f.host)).toEqual(['A', 'Z']);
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

it('hides the archived section by default while preserving archive and unarchive operations', async () => {
  const f = await fixture([
    { id: 'regular', title: 'Regular row', updatedAt: daysAgo(0) },
    { id: 'archived', title: 'Archived row', status: 'archived', updatedAt: daysAgo(1) },
  ]);
  expect(f.host.querySelector('[data-slot="agent-ui-archived-threads"]')).toBeNull();
  expect(titlesIn(f.host)).toEqual(['Regular row']);
  expect(f.runtime.threads.getState().archivedThreadIds).toContain('archived');
  const more = f.host.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    more.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    more.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-archive"]'));
  expect(document.querySelector('[data-slot="agent-ui-thread-action-archive"]')).not.toBeNull();
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await act(async () => { await f.runtime.threads.getItemById('regular').archive(); });
  await until(() => f.runtime.threads.getState().archivedThreadIds.includes('regular'));
  expect(f.host.querySelector('[data-slot="agent-ui-archived-threads"]')).toBeNull();
  await act(async () => { await f.runtime.threads.getItemById('regular').unarchive(); });
  await until(() => f.runtime.threads.getState().threadIds.includes('regular'));
  expect(titlesIn(f.host)).toContain('Regular row');
  expect(f.archive).toHaveBeenCalledWith('regular');
  expect(f.unarchive).toHaveBeenCalledWith('regular');
});

it('controls search, archive section and item menus through unified options', async () => {
  const records: ConversationSummary[] = [
    { id: 'regular', title: 'Regular row', updatedAt: daysAgo(0) },
    { id: 'archived', title: 'Archived row', status: 'archived', updatedAt: daysAgo(1) },
  ];
  const hiddenArchive = await fixture(records, 'en-US', { options: { archive: false } });
  expect(hiddenArchive.host.querySelector('[data-slot="agent-ui-archived-threads"]')).toBeNull();
  const more = hiddenArchive.host.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    more.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    more.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-menu"]'));
  expect(document.querySelector('[data-slot="agent-ui-thread-action-archive"]')).toBeNull();
  expect(document.querySelector('[data-slot="agent-ui-thread-action-rename"]')).not.toBeNull();
  expect(document.querySelector('[data-slot="agent-ui-thread-action-delete"]')).not.toBeNull();

  const readOnly = await fixture(records, 'en-US', { options: false });
  expect(readOnly.host.querySelector('[data-slot="aui_thread-list-search"]')).toBeNull();
  expect(readOnly.host.querySelector('[data-slot="agent-ui-archived-threads"]')).toBeNull();
  expect(readOnly.host.querySelector('[data-slot="agent-ui-thread-action-more"]')).toBeNull();

  const fineGrained = await fixture(records, 'en-US', {
    options: { archive: { list: true, archive: false, unarchive: true }, delete: false },
  });
  expect(fineGrained.host.querySelector('[data-slot="agent-ui-archived-threads"]')).not.toBeNull();
  const regularTrigger = fineGrained.host.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    regularTrigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    regularTrigger.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-menu"]'));
  expect(document.querySelector('[data-slot="agent-ui-thread-action-archive"]')).toBeNull();
  expect(document.querySelector('[data-slot="agent-ui-thread-action-delete"]')).toBeNull();
  expect(document.querySelector('[data-slot="agent-ui-thread-action-rename"]')).not.toBeNull();
});

it.each([
  { options: undefined, maxLength: null },
  { options: { rename: true }, maxLength: null },
  { options: { rename: {} }, maxLength: null },
  { options: { rename: { maxLength: 50 } }, maxLength: '50' },
  { options: { rename: { maxLength: 0 } }, maxLength: '0' },
])('forwards list rename limits to the native input: %j', async ({ options, maxLength }) => {
  const title = 'Existing conversation title';
  const f = await fixture([{ id: 'regular', title }], 'en-US', { options });
  const more = f.host.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    more.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    more.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-rename"]'));
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-rename"]')!.click();
  });
  const input = f.host.querySelector<HTMLInputElement>('[data-slot="agent-ui-thread-rename-input"]')!;
  expect(input.getAttribute('maxlength')).toBe(maxLength);
  expect(input.value).toBe(title);
});

it('allows an individual row to override the list rename limit', async () => {
  const f = await fixture([{ id: 'regular', title: 'Existing conversation title' }], 'en-US', {
    options: { rename: { maxLength: 50 } },
    renderItem: () => <ConversationThreadListItem options={{ rename: { maxLength: 10 } }} />,
  });
  const more = f.host.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    more.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    more.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-rename"]'));
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-rename"]')!.click();
  });
  expect(f.host.querySelector<HTMLInputElement>('[data-slot="agent-ui-thread-rename-input"]')!.maxLength).toBe(10);
});

it('extends, reorders and filters row menu items via menu(defaultItems, item)', async () => {
  const onPin = vi.fn();
  const f = await fixture([
    { id: 'first', title: 'First row', updatedAt: daysAgo(0), group: 'vip' },
    { id: 'locked', title: 'Locked row', updatedAt: daysAgo(0), group: 'locked' },
  ], 'en-US', {
    menu: (defaultItems, item) => {
      if (item.custom?.group === 'locked') return [];
      const pin = {
        key: 'pin',
        label: 'Pin conversation',
        icon: <span data-pin-icon>*</span>,
        onClick: onPin,
      };
      // Place custom action ahead of built-in delete, and keep built-in rename/archive intact.
      const rest = defaultItems.filter((entry) => entry.key !== 'delete');
      const del = defaultItems.find((entry) => entry.key === 'delete');
      return del ? [pin, ...rest, del] : [pin, ...rest];
    },
  });
  const rows = [...f.host.querySelectorAll('[data-slot="aui_thread-list-item"]')];
  expect(rows[0]!.querySelector('[data-slot="agent-ui-thread-action-more"]')).not.toBeNull();
  expect(rows[1]!.querySelector('[data-slot="agent-ui-thread-action-more"]')).toBeNull();
  const trigger = rows[0]!.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    trigger.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-pin"]'));
  const menuSlots = [...document.querySelectorAll('[data-slot="agent-ui-thread-action-menu"] [data-slot]')]
    .map((node) => node.getAttribute('data-slot'));
  expect(menuSlots).toEqual([
    'agent-ui-thread-action-pin',
    'agent-ui-thread-action-rename',
    'agent-ui-thread-action-archive',
    'agent-ui-thread-action-delete',
  ]);
  await act(async () => {
    document.querySelector<HTMLElement>('[data-slot="agent-ui-thread-action-pin"]')!.click();
  });
  expect(onPin).toHaveBeenCalledOnce();
  expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ id: 'first', title: 'First row', status: 'regular' }));
});

it('supports renderTitle, renderItem and custom empty state', async () => {
  const f = await fixture([
    { id: 'a', title: 'Alpha', updatedAt: daysAgo(0), group: 'star' },
  ], 'en-US', {
    renderTitle: (item, defaultTitle) => (
      <span data-custom-title={item.id}>
        {item.custom?.group === 'star' ? '★ ' : null}
        {defaultTitle}
      </span>
    ),
    renderItem: (item, defaultNode) => (
      <div data-custom-row={item.id}>{defaultNode}</div>
    ),
    empty: ({ isSearching }) => (
      <span data-custom-empty={isSearching ? 'search' : 'list'}>
        {isSearching ? 'No matches' : 'Start chatting'}
      </span>
    ),
  });
  expect(f.host.querySelector('[data-custom-row="a"]')).not.toBeNull();
  expect(f.host.querySelector('[data-custom-title="a"]')?.textContent).toBe('★ Alpha');
  const search = f.host.querySelector<HTMLInputElement>('[data-slot="aui_thread-list-search"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'nope');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(f.host.querySelector('[data-custom-empty="search"]')?.textContent).toBe('No matches');

  const emptyList = await fixture([], 'en-US', {
    empty: ({ isSearching }) => (
      <span data-custom-empty={isSearching ? 'search' : 'list'}>
        {isSearching ? 'No matches' : 'Start chatting'}
      </span>
    ),
  });
  expect(emptyList.host.querySelector('[data-custom-empty="list"]')?.textContent).toBe('Start chatting');
});
