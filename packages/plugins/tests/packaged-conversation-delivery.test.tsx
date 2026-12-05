import { useLocale } from "@za38.03/agent-ui-plugins";
// @vitest-environment jsdom
import * as React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import * as Icons from "lucide-react";
import { act, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createRoot, type Root } from "react-dom/client";
import { useAui, useAuiState, type AssistantRuntime } from "@assistant-ui/react";
import { afterEach, expect, it, vi } from "vitest";
import { PluginServiceRuntimeContext, type PluginServiceRuntimePort } from "@za38.03/agent-ui-runtime/plugin-api";
import { ConversationRuntimeProvider, type ConversationThreadBinding } from "@za38.03/agent-ui-runtime";
import { AgentUIRoot, AgentUILocaleProvider, type AgentUILocaleCode, type AgentUILocaleOverrides } from "@za38.03/agent-ui-plugins";
import * as Plugins from "@za38.03/agent-ui-plugins";
import * as PluginSupport from "@za38.03/agent-ui-plugins/plugin-support";
import listDefinition, { ConversationThreadListPlugin, ConversationThreadListRailAction } from "../dist/conversation-thread-list/index.js";
import menuDefinition, { NavigationMenuPlugin } from "../dist/navigation-menu/index.js";
import quoteDefinition, { ConversationQuotePlugin } from "../dist/conversation-quote/index.js";
import { ConversationThreadListPlugin as SourceList, ConversationThreadListRailAction as SourceRail } from "../dist/sources/takeover/conversation-thread-list/index";
import { NavigationMenuPlugin as SourceMenu } from "../dist/sources/takeover/navigation-menu/index";
import { ConversationQuotePlugin as SourceQuote } from "../dist/sources/takeover/conversation-quote/index";
const modes=[{name:"npm",List:ConversationThreadListPlugin,Rail:ConversationThreadListRailAction,Menu:NavigationMenuPlugin,Quote:ConversationQuotePlugin},{name:"portable",List:SourceList,Rail:SourceRail,Menu:SourceMenu,Quote:SourceQuote}];
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
const menuServices: PluginServiceRuntimePort = { get: <T = unknown>(_name: string): T | undefined => undefined, subscribe: () => () => {}, getRevision: () => 0 };
let root:Root|undefined;
afterEach(async()=>{await act(async()=>root?.unmount());root=undefined;document.body.replaceChildren();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function until(predicate:()=>boolean){for(let i=0;i<100&&!predicate();i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5));});expect(predicate()).toBe(true);}
async function mount(content:ReactNode,locale:AgentUILocaleCode="en-US",messages?:AgentUILocaleOverrides){
  vi.stubGlobal("ResizeObserver",class{observe(){} unobserve(){} disconnect(){}});
  Object.defineProperty(HTMLElement.prototype,"scrollTo",{configurable:true,value(){}});
  let active="history";let runtime!:AssistantRuntime;let next=0;
  const load=vi.fn(async(id:string)=>({messages:[{id:`message-${id}`,role:"assistant" as const,content:[{type:"text" as const,text:`Loaded ${id}`}],createdAt:new Date(0),status:{type:"complete" as const,reason:"stop" as const},metadata:{custom:{}}}]}));
  const create=vi.fn(async()=>`new-${++next}`);
  const binding:ConversationThreadBinding={getThreadId:()=>active,activateThread:id=>{active=id;},subscribe:()=>()=>{},loadThread:load,createNewThread:create,getThreadListSnapshot:()=>({isLoading:false,threads:[{id:"history",status:"regular",title:"First history"},{id:"other",status:"regular",title:"Second history"},{id:"blocked",status:"regular",title:"Blocked history",custom:{agentUiDisabled:true}}],archivedThreads:[]})};
  function Capture(){runtime=useAui().threads.__internal_getAssistantRuntime!();return null;}
  const host=document.createElement("div");document.body.append(host);root=createRoot(host);
  const render=(children:ReactNode,lang=locale,overrides=messages)=>root!.render(<ConversationRuntimeProvider endpoint="http://example.test/agent" threadBinding={binding}><AgentUIRoot theme="light"><AgentUILocaleProvider locale={lang} messages={overrides}><PluginServiceRuntimeContext.Provider value={menuServices}><Capture/>{children}</PluginServiceRuntimeContext.Provider></AgentUILocaleProvider></AgentUIRoot></ConversationRuntimeProvider>);
  await act(async()=>render(content));await until(()=>!!runtime&&!runtime.thread.getState().isLoading);
  return {host,load,create,get runtime(){return runtime;},render:async(children:ReactNode,lang=locale,overrides=messages)=>{await act(async()=>render(children,lang,overrides));}};
}
it("preserves conversation service admission and independent new-thread actions",()=>{
  expect(listDefinition.inject).toEqual(["agent-ui.conversations"]);expect(listDefinition.optionalInject).toEqual(["agent-ui.theme","agent-ui.locale","agent-ui.stack-navigation"]);expect(listDefinition.RailAction).toBeUndefined();expect(listDefinition.manifest.capabilities).not.toContain("conversation-create");
  expect(menuDefinition.manifest.id).toBe("navigation-menu");expect(quoteDefinition.optionalInject).toEqual(["agent-ui.locale"]);
});
// Execute the real initialized application template, replacing only its Host imports.
// The popover, list, locale and canonical conversation Runtime are the actual implementations.
async function assistantListApplication(mode: "assistant" | "platform" = "assistant") {
  const source = await readFile(new URL(`../src/plugins/conversation-thread-list/adapters/application/${mode}/index.tsx`, import.meta.url), "utf8");
  // Compile outside jsdom so esbuild receives Node's matching TextEncoder/Uint8Array realm.
  const compiler = createRequire(import.meta.url).resolve("esbuild");
  const code = execFileSync(process.execPath, ["-e",
    'const {transformSync}=require(process.argv[1]);const source=require("node:fs").readFileSync(0,"utf8");process.stdout.write(transformSync(source,{loader:"tsx",format:"cjs",jsx:"automatic"}).code);',
    compiler,
  ], { input: source, encoding: "utf8" });
  const service = {
    refresh: vi.fn(async () => {}),
    getSnapshot: () => ({ activeConversationId: "history" }),
    subscribe: () => () => {},
  };
  const modules: Record<string, unknown> = {
    "react": React,
    "react/jsx-runtime": JSXRuntime,
    "@za38.03/agent-ui-plugins": { ...Plugins,
      usePluginService: (target: string | { getSnapshot(): unknown }, selector?: (snapshot: unknown) => unknown) => {
        const activeConversationId = useAuiState(state => state.threads.mainThreadId);
        if (typeof target === "string") return { ...service, getSnapshot: () => ({ activeConversationId }) };
        return selector === undefined ? target : selector(target.getSnapshot());
      },
    },
    "lucide-react": Icons,
    "@za38.03/agent-ui-runtime": { useAgentRuntime: () => ({ status: "idle" }) },
    "@za38.03/agent-ui-plugins/conversation-thread-list": { ConversationThreadListPlugin },
    "@za38.03/agent-ui-plugins/plugin-support": PluginSupport,
    "../../runtime/plugins": {
      usePluginService: (target: string | { getSnapshot(): unknown }, selector?: (snapshot: unknown) => unknown) => {
        const activeConversationId = useAuiState(state => state.threads.mainThreadId);
        if (typeof target === "string") return { ...service, getSnapshot: () => ({ activeConversationId }) };
        return selector === undefined ? target : selector(target.getSnapshot());
      },
    },
    "../../services/conversations": { AGENT_UI_CONVERSATION_SERVICE: "agent-ui.conversations", EMPTY_CONVERSATION_SNAPSHOT: {} },
    "@za38.03/agent-ui-runtime/ui": { useTheme: () => "light" },
    "../../runtime/context": { useAgentRuntime: () => ({ status: "idle" }) },
    "./assistant.css": {},
  };
  for (const hook of ["useConversations"]) {
    const hookPath = `../src/shared/project/services/hooks/${hook}.ts`;
    const hookSource = await readFile(new URL(hookPath, import.meta.url), "utf8");
    const hookCode = execFileSync(process.execPath, ["-e",
      'const {transformSync}=require(process.argv[1]);process.stdout.write(transformSync(require("node:fs").readFileSync(0,"utf8"),{loader:"ts",format:"cjs"}).code);',
      compiler,
    ], { input: hookSource, encoding: "utf8" });
    const hookModule = { exports: {} };
    new Function("require", "module", "exports", hookCode)((name: string) => {
      if (name === "../conversations") return modules["../../services/conversations"];
      if (!(name in modules)) throw new Error(`Unexpected hook import: ${name}`);
      return modules[name];
    }, hookModule, hookModule.exports);
    modules[`../../services/hooks/${hook}`] = hookModule.exports;
  }
  const output = { exports: {} };
  new Function("require", "module", "exports", code)((name: string) => {
    if (!(name in modules)) throw new Error(`Unexpected application import: ${name}`);
    return modules[name];
  }, output, output.exports);
  return (output.exports as { ConversationThreadListPlugin: ComponentType<ComponentProps<typeof ConversationThreadListPlugin>> }).ConversationThreadListPlugin;
}
it.each(["en-US", "zh-CN"] as const)("%s application list retains its popover, search and close-on-selection", async locale => {
  const ApplicationList = await assistantListApplication();
  const el = await mount(<ApplicationList options={{ search: { value: "Second" } }} />, locale);
  const trigger = () => el.host.querySelector<HTMLButtonElement>(".conversation-thread-list-popover-trigger")!;
  expect(trigger().getAttribute("aria-label")).toBe(locale === "zh-CN" ? "历史会话" : "Conversation history");
  const runtime = el.runtime;
  await act(async () => runtime.thread.composer.setText("Keep my draft"));
  const loadCount = el.load.mock.calls.length;
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await act(async () => trigger().click());
  await until(() => trigger().getAttribute("aria-expanded") === "true");
  const search = el.host.querySelector<HTMLInputElement>(".conversation-thread-list-popover input")!;
  await until(() => document.activeElement === search);
  expect(focus.mock.calls.some((args, index) => focus.mock.contexts[index] === search && args[0]?.preventScroll === true)).toBe(true);
  expect(el.runtime).toBe(runtime);
  expect(runtime.thread.composer.getState().text).toBe("Keep my draft");
  expect(el.load.mock.calls.length).toBe(loadCount);
  expect(el.host.textContent).toContain("Second history");
  expect(el.host.textContent).not.toContain("First history");
  expect(el.host.querySelector(".conversation-thread-list-popover input")).not.toBeNull();
  await el.render(<ApplicationList options={{ search: false }} />);
  expect(el.host.querySelector(".conversation-thread-list-popover input")).toBeNull();
  expect(el.host.textContent).toContain("First history");
  const other = [...el.host.querySelectorAll<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')].find(button => button.textContent?.includes("Second history"))!;
  await act(async () => other.click());
  await until(() => el.runtime.threads.getState().mainThreadId === "other");
  await until(() => trigger().getAttribute("aria-expanded") === "false");
  expect(el.load).toHaveBeenCalledWith("other");
});
it("focuses the history popup without scrolling when search is hidden", async () => {
  const ApplicationList = await assistantListApplication();
  const el = await mount(<ApplicationList options={{ search: false }} />);
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  await act(async () => el.host.querySelector<HTMLButtonElement>(".conversation-thread-list-popover-trigger")!.click());
  const popup = el.host.querySelector<HTMLElement>(".conversation-thread-list-popover")!;
  await until(() => document.activeElement === popup);
  expect(focus.mock.calls.some((args, index) => focus.mock.contexts[index] === popup && args[0]?.preventScroll === true)).toBe(true);
});
it.each(modes)("$name list forwards props, retains selection/search policies, and uses canonical navigation",async({List})=>{
  const el=await mount(<List aria-label={"custom list"} style={{padding:19}} className={"kept"} options={{search:{"aria-label":"custom search"},delete:false}}/>);
  await until(()=>el.host.textContent!.includes("Second history"));expect(el.host.querySelector<HTMLElement>('[aria-label="custom list"]')?.style.padding).toBe("19px");expect(el.host.querySelector('[aria-label="custom list"]')?.classList.contains("conversation-thread-list-plugin")).toBe(true);
  const other=[...el.host.querySelectorAll<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')].find(button=>button.textContent?.includes("Second history"))!;
  await act(async()=>other.click());await until(()=>el.runtime.threads.getState().mainThreadId==="other");expect(el.load).toHaveBeenCalledWith("other");
  const blocked=[...el.host.querySelectorAll<HTMLElement>('[data-slot="aui_thread-list-item-trigger"]')].find(button=>button.textContent?.includes("Blocked history"))!;expect(blocked.closest('[aria-disabled="true"]')?.hasAttribute("inert")).toBe(true);
  expect(el.host.querySelector('[aria-label="custom search"]')).not.toBeNull();expect(el.host.querySelector('[data-slot="aui_thread-list-new"]')).toBeNull();
  await el.render(<List options={{search:{value:"Second",onValueChange:vi.fn()}}}/>);expect(el.host.textContent).toContain("Second history");expect(el.host.textContent).not.toContain("First history");
  await el.render(<List components={{ThreadListItem:()=> <span>Custom row</span>}}/>);expect(el.host.textContent).toContain("Custom row");
});
it.each(modes)("$name list can disable search or all options without filtering or adding a new-thread button",async({List})=>{
  const el=await mount(<List options={{search:{value:"Second"}}}/>);
  await until(()=>el.host.textContent!.includes("Second history"));
  expect(el.host.textContent).not.toContain("First history");
  await el.render(<List options={{search:false}}/>);
  expect(el.host.querySelector('input')).toBeNull();
  expect(el.host.textContent).toContain("First history");
  expect(el.host.textContent).toContain("Second history");
  expect(el.host.querySelector('[data-slot="aui_thread-list-new"]')).toBeNull();
  expect(el.host.querySelector('[data-slot="agent-ui-thread-action-more"]')).not.toBeNull();
  await el.render(<List options={false}/>);
  expect(el.host.querySelector('input')).toBeNull();
  expect(el.host.querySelector('[data-slot="agent-ui-thread-action-more"]')).toBeNull();
  await el.render(<List options={{search:{value:"Second"}}}/>);
  expect(el.host.querySelector('input')).not.toBeNull();
  expect(el.host.textContent).not.toContain("First history");
});
it("initialized platform application renders the AppUIModel header action Slot above search", async () => {
  const ApplicationList = await assistantListApplication("platform");
  const renderSlot = vi.fn((name: string, fallback?: ReactNode) => name === "headerActions" ? <button data-header-action>Custom action</button> : fallback);
  const el = await mount(<ApplicationList renderSlot={renderSlot} />);
  const button = el.host.querySelector("[data-header-action]")!;
  expect(renderSlot).toHaveBeenCalledWith("headerActions", null);
  expect(button.compareDocumentPosition(el.host.querySelector("input")!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  await el.render(<ApplicationList headerActions={<span data-custom-action>Custom action</span>} />);
  expect(el.host.querySelector("[data-custom-action]")?.textContent).toBe("Custom action");
});
it.each(modes)("$name menu default action creates a canonical thread with no Stack and no history Plugin",async({Menu})=>{
  const el=await mount(<Menu presentation="toolbar"/>,"zh-CN");
  const button=el.host.querySelector<HTMLButtonElement>('[data-menu-item-id="new-chat"]')!;
  expect(button.getAttribute("aria-label")).toBe("新建会话"); expect(button.querySelector(".navigation-menu-label")).toBeNull();
  await act(async()=>button.click()); await until(()=>el.runtime.threads.getState().mainThreadId!=="history");
  await act(async()=>el.runtime.threads.switchToThread("history"));
  await el.render(<Menu/>); expect(el.host.querySelector('[data-menu-item-id="new-chat"]')?.textContent).toBe("新建会话");
  await act(async()=>el.host.querySelector<HTMLButtonElement>('[data-menu-item-id="new-chat"]')!.click());
  await until(()=>el.runtime.threads.getState().mainThreadId!=="history");
});
it.each(modes)("$name list retains service refresh and failed history retry including disabled admission",async({List})=>{
  const refresh=vi.fn(async()=>{});const props:ComponentProps<typeof List>={serviceAvailable:true,onRefresh:refresh,snapshot:{listStatus:"error",detailStatus:"error",listError:"Network list",detailError:"Network history",detailErrorConversationId:"other",activeConversationId:"history"},renderList:()=> <span>Custom body</span>};
  const el=await mount(<List {...props}/>);expect(el.host.querySelectorAll('[role="alert"]')).toHaveLength(2);expect(el.host.textContent).toContain("Network list");expect(el.host.textContent).toContain("Custom body");
  const retries=el.host.querySelectorAll<HTMLButtonElement>('[role="alert"] button');await act(async()=>retries[0]!.click());expect(refresh).toHaveBeenCalledOnce();await act(async()=>retries[1]!.click());await until(()=>el.runtime.threads.getState().mainThreadId==="other");
  const before=el.load.mock.calls.length;await el.render(<List {...props} snapshot={{...props.snapshot,activeConversationId:"other"}}/>);await act(async()=>el.host.querySelectorAll<HTMLButtonElement>('[role="alert"] button')[1]!.click());await until(()=>el.load.mock.calls.length>before);
  await el.render(<List {...props} serviceAvailable={false}/>);for(const button of el.host.querySelectorAll<HTMLButtonElement>('[role="alert"] button'))expect(button.disabled).toBe(true);
});
it.each(modes)("$name history rail retains its existing canonical action",async({Rail})=>{
  const el=await mount(<Rail enabled={false}/>);expect(el.host.querySelector('[data-slot="aui_thread-list-new"]')).toBeNull();
  await el.render(<Rail enabled icon={<span>Rail new</span>} buttonProps={{"aria-label":"rail new"}}/>);
  await act(async()=>el.host.querySelector<HTMLButtonElement>('[aria-label="rail new"]')!.click());
  await until(()=>el.runtime.threads.getState().mainThreadId!=="history");
});

it.each(modes)("$name quote exposes renderers/props and follows locale with Host overrides",async({Quote})=>{
  function Preview() { const messages=useLocale("conversationQuote"); return <span>{messages.dismiss}</span>; }
  function Toolbar() { const messages=useLocale("conversationQuote"); return <span>{messages.quote}</span>; }
  const preview=vi.fn(()=><Preview/>), toolbar=vi.fn(()=><Toolbar/>);
  const el=await mount(<Quote renderPreview={preview} renderToolbar={toolbar}/>,"zh-CN");expect(el.host.textContent).toContain("取消引用");expect(el.host.textContent).toContain("引用");
  await el.render(<Quote renderPreview={preview} renderToolbar={toolbar}/>,"en-US",{conversationQuote:{dismiss:"Host dismiss",quote:"Host quote"}});expect(el.host.textContent).toBe("Host dismissHost quote");
  expect(preview.mock.calls.every(args=>args.length===0)).toBe(true);

});

it.each(modes)('$name list forwards grouping and sorting through the delivered implementation', async ({ List }) => {
  const el = await mount(<List
    groupBy={() => 'all'}
    groups={[{ id: 'all', label: 'Custom heading' }]}
    sortCompare={(a, b) => (b.title ?? '').localeCompare(a.title ?? '')}
  />);
  await until(() => el.host.textContent!.includes('Second history'));
  expect([...el.host.querySelectorAll('[data-slot="aui_thread-list-group-label"]')].map(node => node.textContent))
    .toEqual(['Custom heading']);
  expect([...el.host.querySelectorAll('[data-slot="aui_thread-list-item-title"]')].map(node => node.textContent))
    .toEqual(['Second history', 'First history', 'Blocked history']);
  const target = el.host.querySelector<HTMLButtonElement>('[data-slot="aui_thread-list-item-trigger"]')!;
  await act(async () => { target.click(); });
  await until(() => el.load.mock.calls.some(([id]) => id === 'other'));
});
