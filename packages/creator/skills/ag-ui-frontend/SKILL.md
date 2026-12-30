---
name: ag-ui-frontend
description: 一事通登录 (yst-login) and sidebar account integration. Use for AG-UI messages, A2UI surfaces and custom components, shared state, executions, interrupts, Application Events, and Frontend Tools through the project Runtime.
compatibility: One AG-UI Agent connection per Thread; multiple isolated frontend instances reuse canonical Conversation Runtime. Project-owned application, Plugin and supporting Service source are editable; Runtime remains read-only.
allowed-tools: connect_yst_login enable_creator_tools read_file ls glob grep edit_file
---

# AG-UI Frontend

For standalone 一事通 login start with `connect_yst_login` preview=true.
Read only sections needed for unresolved integration details. Keep the Host's transport, workflow URL and abort signal.
Connect additional approved same-origin business requests through the project
ystFetch wrapper. Never replay writes. Check preview traffic separately.
Use the existing useAuthSession controller and selector, and useYstUser for
profile data. Never add credentials or profile fields to AG-UI messages or
model context automatically.

Maintain this data flow:

```text
AG-UI / Mock transport -> Agent Runtime -> Runtime Context Hooks -> UI Plugin -> project UI stack
```

## Current project contract

- `useAgentRuntime(snapshot => snapshot.messages)` returns normalized Agent messages, including user, assistant, reasoning, activity, and tool-related messages represented by Runtime Core.
- `useAgentRuntime<TState, TState>(snapshot => snapshot.state)` returns shared Agent state and must be narrowed safely before property access.
- `useAgentRuntime(snapshot => snapshot.run).status` is `idle`, `running`, `awaiting-input`, or `error`; a run error carries the user-visible failure detail.
- `useAgentRuntime(snapshot => snapshot.executions)` exposes each Tool, Reasoning, Step, and Subagent lifecycle directly. Never replace local execution status with a generic Run loading flag.
- `useAgentRuntime(snapshot => snapshot.interrupts)` returns only current pending interrupts.
- `usePluginActions()` exposes instance-scoped Agent commands; `useAgentRuntime()` returns an imperative Runtime handle with commands, `getSnapshot()` and `subscribe()`. Pass a selector to subscribe to the fields needed for rendering. Runtime-only UI state belongs in a named service or runtime store, not in AppUIModel composition.
- `usePluginEvents()` is the inbound, live-only Application Event channel. Subscribe only to names declared in the Plugin manifest and registered through the application's `Agent.appEventSchemas`.
- `usePluginService()` remains the component API for named Plugin capabilities.
- Explicit application/Host `toolkit` frontend entries or project frontend-tool sources own the operations advertised to the Agent; providing a Plugin Service alone never exposes a tool.

## Boundaries

- Multiple assistants belong in the application layer: use the installed Runtime's `AgentUIProvider` and `AgentUIApplication`, with stable `agentId`, endpoint and per-Agent services. Business components control visibility through `hidden`; keep inactive instances mounted for background runs. Each assistant sends only its own input in its current Thread; only explicit new-conversation actions create a new threadId. Workflow buttons may set `ConversationComposerSend.endpoint` for one send without changing assistant identity. Native continuations and retries retain the original URL. History navigation reopens an explicitly scoped `{ agentId, threadId }`. Use the installed public declarations; do not create a second message store or copy Runtime/Context into Plugins.
- In a shared model, layout edits affect every assistant using it. Inspect application configuration and clarify the affected owner when the requested instance is ambiguous. Creator preview overrides require the specific instance ID and must not retarget other assistants.

- Do not instantiate an AG-UI client or manage a second Agent Runtime inside a Plugin.
- Do not invent a separate public message or state protocol when the Plugin Contract already exposes AG-UI data.
- Event, snapshot, delta, streaming, tool-call, and error normalization belongs in the frontend Runtime layer; Plugins render the normalized hook values.
- Never expose or import AG-UI `CUSTOM`, `CustomEvent`, `BaseEvent`, `RawEvent`, `rawEvent`, or `@ag-ui/core` from Plugin code. Preserve an explicitly supplied backend business event name and payload; never guess an unknown payload shape. Distinguish its consumers: a chat message renderer uses `defineDataMessageUI`, `definition.dataMessageUIs` and `manifest.data.messageUI`, and validates its raw `data`; a live Application Event subscriber uses `Agent.appEventSchemas`, `manifest.data.events` and `usePluginEvents`. Do not add a duplicate subscriber merely to render a chat message. Application schema transforms do not rewrite message data.
- For Application Event subscriptions, reuse an existing schema module; otherwise create an application-owned module relative to actual sourceRoot (for example `agent-contract/agent-events.ts`) and wire it through `Agent.appEventSchemas`. That directory is optional, not a preinstalled Runtime requirement. A Plugin-local schema wired through the application is also valid.
- Frontend Tools use standard AG-UI `RunAgentInput.tools`, `TOOL_CALL_*`, `ToolMessage`, and a continuation Run. Never encode a frontend Tool call as `CUSTOM`, a new UserMessage, or a Plugin-specific protocol.
- For Host page operations, use `<Agent toolkit={toolkit} />` with `type: "frontend"`, `parameters`, `execute` and optional `render`. For component-driven interaction, use `type: "human"` and `render`, then submit `addResult` from the component. Existing frontendTools sources remain valid; configure their render/display as same-name backend toolkit entries. Keep permissions, cancellation and historical rendering; do not introduce a separate UI registry. These Host paths require no Provider Plugin, Service registration or generated tool module.
- When a capability is shared by Plugins, reuse or define a stable Service seam, let a Provider Plugin declare and provide it, and expose only the application-authorized operations through project frontend tools.
- Tool names use `lower_snake_case`. Host tools declare JSON Schema and validate unknown input inside execute. Project tools may use `z.strictObject(...)` as the validation/JSON Schema source and resolve Services at execution time. Return short serializable results.
- Do not infer that every Service method should be exposed. Capability ownership and Agent exposure permission are separate decisions.
- Plugins must never self-register Frontend Tools or import AG-UI Tool types. They only provide capabilities through the existing Service lifecycle.
- Do not invent Application Events to replace standard Activity/Tool/Run lifecycle, persistent shared state, local Plugin communication, or frontend commands. An explicitly supplied business-job CUSTOM notification can drive a live panel through the application channel; it does not become standard Runtime execution progress or gain history/replay. A single Plugin's private projection may use component state and update by the supplied business ID. Subscribe in `useEffect` and return the unsubscribe function. Use existing shared state/services when persistence or cross-Plugin sharing is actually required.
- A request for different layout or placement is not an AG-UI Runtime change.
- Implement AG-UI presentation in the project's application/Plugin layer and supporting Service source, using the actual sourceRoot. Keep Runtime and Framework source read-only.

For interaction semantics, use product needs, AG-UI, project contracts and the installed public APIs.

## History, attachments, speech and feedback services

These capabilities have built-in defaults and project-owned service wiring.
Business connection options use Agent props or project-owned implementations;
keep server credentials out of browser code. Before connecting a business
history, upload, transcription or feedback service, read
[service configuration](references/service-configuration.md).
Users supply missing endpoint/authentication/payload details. Creator edits
project wiring and services/ HTTP integration with ordinary read/edit/create
tools. Optional Service preflight tools check topology, public declarations and
current references without separate user confirmation. Explain the affected
operations and shared callers, preserve explicit custom adapters and Plugin
layout, and report applied changes and verification accurately.

## Frontend Tool execution and replay contract

For capability or renderer integration details, read the packaged
[Frontend Tool lifecycle reference](references/frontend-tool-lifecycle.md).

1. Product side effects belong only in Tool `execute`: open dialog, navigate,
   select item, change editor file, modify application state, write storage, copy
   clipboard, download, call mutation API, submit form, or trigger a host action.
2. A Tool renderer is a replayable projection. Assume history load, thread/branch
   switch, remount, React StrictMode and virtualization can mount it again.
   `render / mount useEffect != tool invocation`.
3. Never implement Agent behavior with
   `useEffect(() => capability.doSomething(), [])`. Instead use
   `execute -> capability.doSomething()` and `render -> args/result/status`.
   UI measurement, ResizeObserver, subscription cleanup, focus and animation
   effects remain legitimate.
4. Results must carry a historical receipt sufficient to render args/result/status
   without checking today's application state. An opened dialog result can contain
   `{ opened: true, title: "Settings" }`; history does not require it to stay open.
5. History restoration must never execute Frontend Tools. An execute on history
   load is a Runtime bug; do not patch it with renderer `isHistory` workarounds.
6. Keep `Plugin -> Service` for Plugin-shared capabilities; existing Host page
   methods can be exposed through explicit `toolkit` frontend entries or existing `Agent.frontendTools` sources. Both use
   `Application -> allowed operation` and `Runtime adapter -> Agent UI native frontend execute`. Plugins never
   register Tools. Preserve root-only execution scope until subagent attribution
   has its own contract. Do not add another TOOL_CALL executor or CUSTOM protocol.

## Official integrations

When Agent UI provides a specialized integration:

1. Inspect the official integration at the project's pinned upstream revision first.
2. Reuse its public semantic contracts where possible.
3. Do not bypass AgentUICreator application permission.
4. Model reusable adaptation as an Integration, not as a Demo Plugin.

Business forms use the existing Host frontend-tool API with the project's installed form library. Reuse its field setters, validation and business submit method. There is no form-specific factory or automatically exposed form operation. See the packaged public Frontend Tools guide for the AntD Form example.

Integration installation != automatic Agent permission. Operations are exposed
only by application frontend-tool modules or an explicitly supplied Host source.
Integrations can be pluginless and tool-less. Demo consumers own UI, field names,
Service lifecycle and replayable receipts; the Integration owns reusable contracts.

## Agent UI Generative UI

The official `a2ui` Plugin is opt-in. Add it at application scope through the
existing Plugin enablement flow only when requested. Re-enable an existing
instance instead of adding a duplicate. Disable it to keep project code.
For permanent removal follow the confirmed `purge_ui_plugin` flow in the
app-ui-model skill. Keep the shared Plugins npm dependency.
For custom components, inspect the Plugin contract and
edit `<sourceRoot>/plugins/a2ui/index.tsx`, the generated application wrapper.
Import `defineA2uiComponent` and `a2uiSchema` from
`@za38.03/agent-ui-plugins/a2ui`, then pass the component registrations as
`components` to the existing implementation. Keep a standard `Card` or
`Column` around custom nodes, and use the `submit` callback supplied to the
component for its declared action. Use `disabled={!submit}` for custom business
controls and keep local details or navigation available in history. Registering components only needs an
application-layer edit. Keep component props out of AppUIModel and use the
existing Runtime to receive A2UI activity and return actions.

`@za38.03/agent-ui-plugins/generative-ui` is the canonical component vocabulary and
renderer. Prefer official vocabulary before creating custom components. Inspect
the project's installed version: do not infer capabilities from unreleased
source or from the presence of related CSS selectors.

- Install optional `integration/generative-ui` for the shared factory, official
  styled vocabulary, Action Registry and public component export. These files
  are managed together as one optional Integration, not a default Foundation.
- `createAgentUIGenerativeUI` exposes `present()` and `promptUser()` capabilities.
  Capability availability does not grant Agent permission. Do not automatically
  mount or advertise `present` / `prompt_user`; explicit Tool authorization requires a separate product decision.
- Use the pinned package types and official Form `$input` collection; do not infer availability from CSS selectors.
- Keep optional source provenance and official styles under Source Registry;
  regenerate from the pinned package-owned upstream source. CSS permits only
  mechanical `.agent-ui-conversation` selector scoping, with no visual redesign.

## Localization ownership

Vendor-owned code must remain locale-agnostic and unmodified; all product
localization is owned by AgentUICreator composition, adapters, plugins, and Host
UI. Reuse existing official domain copy through `useLocale(namespace)`;
`Agent.locales` overrides only existing keys, not arbitrary new namespaces. For
new business copy, reuse or create a project-owned shared messages module with
domain namespaces and complete `en-US` / `zh-CN` parity. Select messages there
with the unified `useLocaleCode()` value and pass messages to presentation
helpers; do not create per-Plugin i18n hooks, language branches or another locale
state. See the packaged Plugin API's localization example. Preserve protocol IDs, enums, schema and persisted fields;
locale is a view concern. Prefer public props/composition, then owned adapters.
If upstream lacks a seam, record a localization gap instead of modifying vendor.
Include `pnpm check:i18n` where available and check new copy during upgrades.

## 版本建议与工具更新

版本清单、最低 Creator 版本及包兼容范围只作参考，不因版本差异拒绝用户升级、初始化、启用插件、规划源码接管或继续使用 Creator。检测到 Creator 新版时只提醒用户按原安装方式手动升级，不代装、不强制升级。以当前项目代码为准，包括用户和其他 Agent 的修改，不保存或校验历史实现基线。保留接管来源版本、目标快照完整性、实际 API、确认和本次操作的并发及事务保护；实际安装或编译失败如实报告。详见 docs/architecture/unified-update-center.md。
