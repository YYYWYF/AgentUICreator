import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useAui, type AssistantRuntime } from "@assistant-ui/react";
import { AgentUIRoot, AgentUILocaleProvider } from "@za38.03/agent-ui-plugins";
import { ConversationRuntimeProvider } from "@za38.03/agent-ui-runtime";
import { ConversationThreadListPlugin } from "../dist/conversation-thread-list/index.js";
import { ConversationThreadListPlugin as SourceThreadList } from "../dist/sources/takeover/conversation-thread-list/index";
import { createConversationService } from "../src/plugins/conversation-service/adapters/presentation/service.js";
import { createConversationServiceThreadBinding } from "../src/plugins/conversation-service/adapters/presentation/thread-binding.js";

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
});
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100 && !predicate(); i++)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(predicate()).toBe(true);
}

async function fixture(List: typeof ConversationThreadListPlugin, fail: boolean) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value() {} });
  const records = [{ id: "current", title: "Current" }, { id: "other", title: "Other" }];
  const rename = vi.fn(async (id: string, title: string) => {
    if (fail) throw new Error("CONVERSATION_HTTP_ERROR_503");
    records.find(item => item.id === id)!.title = title;
  });
  const service = createConversationService({ dataSource: {
    list: async () => records.map(item => ({ ...item })),
    get: async id => ({ id, title: records.find(item => item.id === id)!.title, history: { format: "langchain", messages: [] } }),
    delete: async () => {},
    rename,
  } });
  const binding = createConversationServiceThreadBinding(undefined, "current");
  const detach = binding.attachConversationService(service);
  dispose = () => { detach(); service.dispose(); };
  await service.refresh();
  let runtime!: AssistantRuntime;
  function Capture() { runtime = useAui().threads.__internal_getAssistantRuntime!(); return null; }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <ConversationRuntimeProvider endpoint="http://example.test/agent" threadBinding={binding}>
      <AgentUIRoot theme="light"><AgentUILocaleProvider locale="en-US"><Capture /><List /></AgentUILocaleProvider></AgentUIRoot>
    </ConversationRuntimeProvider>,
  ));
  await until(() => !!runtime && !runtime.thread.getState().isLoading && host.textContent!.includes("Other"));
  const row = [...host.querySelectorAll<HTMLElement>('[data-slot="aui_thread-list-item"]')]
    .find(item => item.textContent?.includes("Other"))!;
  const more = row.querySelector<HTMLButtonElement>('[data-slot="agent-ui-thread-action-more"]')!;
  await act(async () => {
    more.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    more.click();
  });
  await until(() => !!document.querySelector('[data-slot="agent-ui-thread-action-rename"]'));
  await act(async () => document.querySelector<HTMLElement>('[data-slot="agent-ui-thread-action-rename"]')!.click());
  await until(() => !!row.querySelector('[data-slot="agent-ui-thread-rename-input"]'));
  const input = row.querySelector<HTMLInputElement>('[data-slot="agent-ui-thread-rename-input"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, "Updated on blur");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { row, input, rename, service, records, runtime };
}

it.each([
  { name: "npm", List: ConversationThreadListPlugin, fail: false },
  { name: "npm", List: ConversationThreadListPlugin, fail: true },
  { name: "source", List: SourceThreadList, fail: false },
  { name: "source", List: SourceThreadList, fail: true },
])("$name saves on blur and exits editing when failure is $fail", async ({ List, fail }) => {
  const f = await fixture(List, fail);
  expect(f.rename).not.toHaveBeenCalled();
  const outside = document.createElement("button");
  document.body.append(outside);
  await act(async () => outside.focus());
  await until(() => f.row.querySelector('[data-slot="agent-ui-thread-rename-input"]') === null);
  expect(f.rename).toHaveBeenCalledExactlyOnceWith("other", "Updated on blur");
  const expected = fail ? "Other" : "Updated on blur";
  expect(f.row.querySelector('[data-slot="aui_thread-list-item-trigger"]')?.textContent).toBe(expected);
  expect(f.runtime.threads.getItemById("other").getState().title).toBe(expected);
  expect(f.service.getSnapshot().conversations.find(item => item.id === "other")?.title).toBe(expected);
  expect(f.records.find(item => item.id === "other")?.title).toBe(expected);
  expect(document.activeElement).toBe(outside);
});

it("Enter blurs and saves once, then restores row focus", async () => {
  const f = await fixture(ConversationThreadListPlugin, false);
  await act(async () => { f.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await until(() => f.row.querySelector('[data-slot="agent-ui-thread-rename-input"]') === null);
  expect(f.rename).toHaveBeenCalledExactlyOnceWith("other", "Updated on blur");
  expect(document.activeElement).toBe(f.row.querySelector('[data-slot="aui_thread-list-item-trigger"]'));
});

it("Escape cancels without saving", async () => {
  const f = await fixture(ConversationThreadListPlugin, false);
  await act(async () => { f.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await until(() => f.row.querySelector('[data-slot="agent-ui-thread-rename-input"]') === null);
  expect(f.rename).not.toHaveBeenCalled();
  expect(f.runtime.threads.getItemById("other").getState().title).toBe("Other");
});
