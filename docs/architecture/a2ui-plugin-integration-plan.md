# 通过一个 UI Plugin 启用 A2UI

**插件交付与接管 · 2026-12-16**

现有 Plugins 包已增加可选的官方插件 `a2ui`。开发者在 Creator 中添加它，已经能通过 AG-UI 输出 A2UI 的 Agent 就可以在原会话中展示卡片、表单和按钮。使用内置组件时，目标是零额外配置。使用业务组件时，开发者在项目自有的插件入口传入组件表。本方案使用当前锁定依赖，无需新 npm 包、版本调整或项目结构迁移。

展示、组件注册和动作回传通过同一个插件交付。Runtime 通过正式动作端口连接原生续跑，同时兼容纯卡片出站消息切片。下文保留实施设计及已验证的能力边界。

## 安装和卸载

三个默认模板均不安装 A2UI。可在 Creator 中输入 `/enable a2ui`，选择「A2UI 交互卡片」并确认添加。两个 A2UI 示例使用同一个插件。

- 临时停用时输入 `/disable a2ui`，选择已有实例。项目文件会保留，再次启用可继续使用原来的定制。
- 彻底卸载时告诉 Creator「彻底删除 A2UI 插件和项目内的插件源码」，核对范围后确认。卸载会删除项目内的 A2UI 实例、应用层和已接管的实现。其他插件仍使用共享的 npm 包。再次安装默认使用 npm 实现。

## 当前职责和源码接管

- 项目应用层 `<sourceRoot>/plugins/a2ui/index.tsx` 默认导入 npm 实现。业务组件、`readOnly`、样式和无障碍属性直接在这里配置。只有用户同意接管后，Creator 才会把实现导入切换到本地。
- 接管后，`source/adapters/a2ui.tsx` 负责决定哪些卡片能交互以及何时提交。`source/adapters/renderer.ts` 负责解析 Surface、校验组件、绑定表单和组装动作。共享的上游转换函数、组件库和样式通过 Plugins 的公开子路径使用。
- 会话展示插件按 `artifact:<toolName>:<kind>` 查找独立视图。只有调用 ID 为 `<kind>:<id>` 且 artifact 含有同名字段时才匹配。`a2ui` 注册 `artifact:present:a2ui`。普通 `present` 和未注册的卡片沿用宿主工具展示及分组。
- Runtime 沿用原生 Thread 和 AG-UI 续跑，提供活动来源和动作端口。成功结束且没有待回答问题或审批的实时卡片才能提交。提交失败或取消时原卡可重试，未完成回复里的新卡片保持只读。恢复的历史消息不会获得提交权限。

此前试验分支中已生成的 `toolkit.present` 需要单独迁移插件定义。已接管旧版 `conversation-surface` 的项目还需检查并合并展示分发逻辑。npm 更新不会重写这些项目文件。

## 当前使用方式与验证结果

添加官方 `a2ui` 插件后，当前会话本轮实时收到的卡片可在会话空闲时回传动作。标准输入框采用原生实时绑定，点击按钮时发送用户刚输入的值。跨次执行的新卡片显示在后续回复中，历史卡片保留并禁用。`readOnly={true}` 可让应用明确选择只读展示，缺少动作端口的 Runtime 也使用只读展示。

自定义组件继续从 `@za38.03/agent-ui-plugins/a2ui` 导入 `a2uiSchema` 与 `defineA2uiComponent`。现有单参数 `render(props)` 继续可用；需要交互的组件使用第二个参数的 `submit`，回传该节点在 A2UI 中声明的动作。

```tsx
const components = {
  StatusPanel: defineA2uiComponent({
    description: 'Current status',
    properties: a2uiSchema.object({ value: a2uiSchema.string() }),
    render: ({ value }, { submit }) => (
      <section>
        <output>{value}</output>
        {submit && <button onClick={submit}>{messages.continue}</button>}
      </section>
    ),
  }),
};
```

示例中的按钮文案由应用放入自己的 locale 字典。服务端节点需声明 `action: { name: 'continue', context: { ... } }`，动作随当前 Thread 的下一次请求进入 `forwardedProps.a2uiAction.userAction`。业务组件仍需由标准根容器包裹。自定义组件与五类标准输入控件同卡时，当前版本显示中英文限制提示并只读呈现；可用两个 Surface 组合展示与输入。

本地 macOS Chrome 已通过实际 HTTP/SSE 测试服务验证标准输入最新值、自定义按钮、双击单次发送、历史卡片禁用、双 Agent 隔离、普通 present 动作隔离、取消、错误恢复与新会话。该测试服务是隔离工程中的模拟 Agent，正式业务后端和真实 Windows 的验收仍待执行。旧 Runtime 缺少动作导出的情况已用可执行 ESM 验证只读回退。

以下内容记录早期实施计划与上游实验。当前交付位置与接管方式以上文为准。

## B 阶段具体实施计划

**已获授权并实施 · 2026-12-02。** 本节以已经完成的 A 为起点。B 的目标是用户点击当前卡片上的按钮后，动作通过当前 Agent 的连接到达服务端，随后在同一会话显示处理结果。开发者仍通过添加同一个插件启用能力，自定义组件继续在项目薄应用层注册。实现状态和实测边界见上节。

### 需求与开发者体验

普通卡片的按钮按 A2UI 消息里的动作定义回传。项目沿用当前 Agent 的 endpoint、鉴权、ctx 和已提交的业务参数。用户在输入框中尚未发送的草稿继续归 Composer 管理。一次点击对应一次动作请求，快速双击也要验证请求次数。

自定义业务组件可在既有注册接口的渲染回调中取得额外的产品动作上下文。拟采用第二个参数提供当前节点的动作及受控发送函数，原来只接收 props 的组件可以继续使用。具体类型在实现中通过独立消费者验证。参数校验、默认值与转换仍只执行一次，动作信息在业务 props 校验之外传递，保证 schema 不会意外丢掉发送通道。组件只在实际存在的动作、匹配的 Surface 和可交互状态下获得该通道。

### 影响范围与具体文件

| 修改位置 | 具体调整 | 验证重点 |
| --- | --- | --- |
| `packages/runtime/src/plugin-api/a2ui.ts`（新增）与 `plugin-api/index.ts` | 把当前实验文件里的原生动作转发整理为正式产品 Hook。公开签名使用 `Readonly<Record<string, unknown>>`，在 Runtime 内调用现有 `useAgUiSendA2uiAction`。 | Hook 在当前 Conversation Provider 下读取原有实例；公开声明满足中性类型门禁；动作只进入当前 Thread。 |
| `packages/runtime/src/compatibility/conversation-request-routing.ts` | 在现有续跑判断中识别有效的 `forwardedProps.a2uiAction.userAction`。沿用当前轮次保存的请求路由和上下文。 | 同一 Thread 中从不同工作流 URL 发起的卡片都继续请求正确地址；自定义 fetch 与预览覆盖继续生效。 |
| `packages/runtime/src/compatibility/conversation-outgoing-messages.ts` | 对 A2UI 动作续跑使用现有消息增量约定，处理纯卡片历史被上游过滤后的情况。 | 最终请求携带动作；上一条 user 消息不会因位于过滤后的历史末尾而重发。普通消息、工具结果和中断恢复分别回归。 |
| `packages/plugins/src/composer-data/request-parts.ts` | 在现有请求组装中识别同一类 A2UI 续跑，复用已提交的请求计划和业务参数。 | 带业务参数、引用或附件的上一轮请求可正确继续；当前编辑草稿不会被当成新输入提交。自定义 request adapter 的最终输出也要检查。 |
| `packages/plugins/src/plugins/a2ui/adapters/presentation/a2ui.tsx` | 增加当前消息和 Thread 的交互判定、动作绑定以及只读呈现。 | 当前卡片、旧卡片、运行中、错误、取消和双 Agent 的状态一致；点击处理器与按钮外观使用同一判定。 |
| `packages/plugins/src/plugins/a2ui/adapters/presentation/renderer.ts` | 保留 A 的只读渲染入口，添加可交互路径和受控的产品动作上下文。按 Surface 内容选用官方实时 renderer 或保留业务节点的快照转换。 | 普通 `present` 和 A2UI 分别使用自己的渲染实例；标准表单保留 artifact；自定义组件继续校验并保持 React 状态。 |
| `packages/plugins/src/catalog/public-component-contracts.json`、相关 locale 与测试、`scripts/verify-public-packages.mjs` | 补齐 Creator 可读的使用说明、交互限制和产物检查。需要新增提示时进入统一 locale 层。 | 新旧 Runtime 消费者、当前组件注册示例、类型推断、中英文提示及生产构建通过对应检查。 |

这些改动继续使用现有 Plugin toolkit、会话 Runtime 和中间件顺序。包版本与依赖沿用当前声明。Runtime 的改动范围限定为产品动作端口及 A2UI 续跑兼容，具体补丁须能逐项对应上表。正式实现遇到额外机制调整或新依赖需求时，先说明实际原因再审阅。

### 卡片交互规则

1. 先验证消息的 `a2ui:<surfaceId>` 标识、可重放的 `artifact.a2ui` 与实际 Surface。动作回调只接收匹配该 Surface 的 `a2ui:action`。普通 `present` 使用宿主自己的展示逻辑。
2. Thread 允许响应且空闲时，只有本轮实时收到、仍可见而且尚未被替换的 Surface 能提交。同一轮的卡片可以分布于不同消息。历史卡片保留 Tab 切换，业务按钮和输入控件禁用。
3. 请求开始后禁用当前卡片的提交。增加点击到运行状态更新之间的防重处理，并在实际运行结束、错误、取消或发送未能启动时恢复正确状态。测试需要覆盖快速双击与键盘触发，避免提交被永久锁住。
4. 同一 Run 中的更新和删除由现有上游聚合处理。跨 Run 返回的卡片按当前消息历史追加，旧卡片留作记录并设为只读。若后端发权威 `MESSAGES_SNAPSHOT`，按现有合并策略验证其效果。
5. 缺少正式动作端口的旧 Runtime 使用 A 的只读展示。通过稳定选择只读或交互组件来遵守 Hook 调用规则，并用原生 ESM 和生产打包器实测可选导出访问，确认旧包可正常加载。

### 在真实应用中验证官方 Mock

现有官方 Mock 目录已纳入 `a2ui-interactive-order` 和 `a2ui-form-controls`。Creator 的「设置 → 示例与回放 → 结构化结果与交互界面」显示「A2UI 交互卡片」与「A2UI 表单输入」，打包时交付对应场景。两者都声明 `resources: ['a2ui']`，复用现有资源检查、安装和启用流程。

在「示例与回放」启动服务并选择场景，然后在「连接 Agent」选择「使用示例 Agent」，回到业务应用助手发送任意消息。卡片场景可点击确认或取消，表单场景可编辑姓名并保存，回复中回显实际提交的 context。两个场景只模拟界面与 Agent 消息交互。

实机验证使用维护示例 `creator-assistant-host` 的独立副本，通过既有官方资源安装接口启用 a2ui，并使用现有 Creator Dock 和 Host Preview 插件连接。业务页面、助手 Shell、聊天布局与输入框来自真实项目代码。维护示例自身没有加入探索性配置。Chrome 已实际经过 Mock 面板选择、连接切换、聊天发消息、卡片确认及表单姓名回显。验证入口为本次启动的本地服务。

### 标准表单与自定义组件

先完成“展示组件加普通按钮”的完整回传，作为 B 的第一项验收。标准节点的输入和按钮使用官方实时 renderer，保留 `artifact.a2ui`，再验证实际发送的是用户刚输入的值。

含已注册业务展示组件、普通按钮的 Surface 继续使用扩展快照转换。标准控件和业务控件都通过同一受控动作通道回传。业务节点与五类标准输入同卡的情况，仍受当前锁定版实时转换器的公开接口限制；实施时保留前文的限制提示与验证边界。完整混合表单需要单独证明其值绑定，不能凭按钮能点击就视为通过。

### 按步骤实施与验收

| 步骤 | 交付与验证 | 完成条件 |
| --- | --- | --- |
| B1 接通动作并修正请求 | 增加正式 Hook，调整现有路由、出站切片和 Composer 续跑识别。用当前锁定版控制器配合内存 Agent 捕获最终出站请求。 | 纯卡片和卡片加文本两种回复下，一次动作只发一次；Thread 与工作流路由正确，旧 user 消息没有重发。普通文本、工具结果、中断恢复和自定义请求适配器回归通过。 |
| B2 接入卡片和自定义组件 | 在既有插件 renderer 绑定动作，增加历史只读和防重控制，向业务组件传递受控上下文。使用独立的通用状态面板测试工程。 | 最新卡片可提交，历史卡片和运行中的卡片只读；普通 `present` 的同名动作无法触发 A2UI 续跑；自定义组件的 props 校验与状态保持通过。 |
| B3 验证输入与生命周期 | 浏览器填写标准输入，点击发送，观察请求与响应。覆盖同 Run 更新/删除、跨 Run 追加、取消、错误恢复、切换会话及两个独立 Agent。 | 请求中的 context 与输入值一致；跨会话的数据和动作互不混用。错误与取消后的可交互状态符合现有会话生命周期。 |
| B4 验证交付 | 从 Creator 添加同一个插件，在当前与缺少动作端口的 Runtime 中分别测试，检查 npm 默认实现和源码接管闭包。 | 生产前端独立构建，业务组件注册和样式可用，旧 Runtime 只读可加载；包版本与依赖声明符合本次约束。 |

现有定向测试扩展于 `packages/plugins/tests/a2ui.test.tsx`、`packages/plugins/tests/composer-request-parts.test.tsx`、`packages/runtime/tests/conversation-request-routing.test.ts`。出站续跑复现增加集成回归，覆盖真实的控制器投影和最终请求，避免只测一个布尔判断。涉及 beforeRequest 的身份与取消检查沿用已有测试入口。

每个有意义的代码增量运行相关测试与类型检查。最终执行前文列出的代码质量、工作区构建、公共包构建、包边界、兼容元数据、完整性和独立消费者检查。新增文案运行语言检查。路径与打包调整考虑 Windows，模拟请求、浏览器、真实业务后端与真实 Windows 的结果分别记录。所有探索性操作放在隔离项目中。

**验证记录**涵盖当前锁定依赖的请求集成测试、浏览器 HTTP/SSE 交互、公开类型与独立消费者。检查失败及环境限制在本次交付说明中列明。

## 开发者怎样使用

1. 在已有 Agent 前端添加官方插件 `a2ui`。复用官方 catalog 与薄应用层生成流程。模型里只向 `applicationPlugins` 追加一个条目 `{ "pluginId": "a2ui" }`。已有应用项继续保留，不需要给卡片选一个布局插槽。
2. Agent 在已有连接上发送 `ACTIVITY_SNAPSHOT`，设置 `activityType: "a2ui-surface"`，在 `content.a2ui_operations` 中给出 Surface 操作。同一 `messageId` 的替换快照要提供该快照下仍需展示的完整 Surface 操作。替换后省略的卡片会撤下，并失去提交资格。前端根据消息显示卡片。已有 Agent 若只返回普通文本，需要它的提供方支持这种输出；添加前端插件本身不会使 Agent 生成 A2UI。
3. 可选定制放在生成项目的 `<sourceRoot>/plugins/a2ui/index.tsx`。组件表由该项目维护，可以复用项目现有 React 组件和样式。一个业务组件只需一条注册记录，无需单独创建官方插件、接管源码或修改 AppUIModel。

例如，订单项目可以把下列组件节点放进 `updateComponents.components`。根节点沿用标准容器，`OrderBadge` 与项目注册名一致。随后发送含 `/order/status` 的数据快照即可更新显示。

```json
[
  { "id": "root", "component": "Card", "child": "badge" },
  { "id": "badge", "component": "OrderBadge", "status": { "path": "/order/status" } }
]
```

下面是拟议的注册接口。应用只从插件子路径导入，schema 构造器和类型随已有 Plugins 包提供；示例中的接口名称待实现时确定。注册表定义在组件外，`OrderBadge` 是项目已有的 React 组件，`Implementation` 是薄应用层导入的插件展示组件。

```tsx
import { a2uiSchema, defineA2uiComponent } from '@za38.03/agent-ui-plugins/a2ui';

const components = {
  OrderBadge: defineA2uiComponent({
    description: 'Order payment status',
    properties: a2uiSchema.object({ status: a2uiSchema.enum(['paid', 'pending']) }),
    render: ({ status }) => <OrderBadge status={status} />,
  }),
};

export function A2uiPlugin(props: A2uiPluginProps) {
  return <Implementation {...props} components={components} />;
}
```

Plugins 用自己已声明的 Zod 实现该入口。公开 props 和组件定义辅助函数使用产品类型，保证 `render` 能推断出已解析的 props，且插件的公开声明通过现有边界扫描。应用无需声明 Zod 或 assistant-ui。适配层在调用业务 renderer 前对业务字段执行 `properties.safeParse`，仅传递成功结果的 `data`；children 等约定的展示参数单独处理。校验失败跳过该节点，保留同卡片的有效内容。Node 实测中，上游把数字、缺失必填值和对象都传给了声明枚举的 renderer，单独提供 schema 不足以完成校验。

## 已核对的上游能力

| 当前锁定包 | 在本项目中可复用的能力 |
| --- | --- |
| `@assistant-ui/react-ag-ui@0.1.13` | 现有 `ConversationRuntimeProvider` 已调用 `useAgUiRuntime`。上游消费 A2UI 快照，将可转换的 Surface 投影成名为 `present` 的消息部分。公开 Hook `useAgUiSendA2uiAction` 可向当前 Thread 回传用户动作。 |
| `@assistant-ui/generative-ui@0.0.13` | `/a2ui` 已公开操作归并、Surface 转换和快照重放 API。`/react` 提供 `JSONGenerativeUI`、组件库、渲染和动作注册。项目已有 `createAgentUIGenerativeUI` 合并官方样式组件和应用组件。 |
| `@assistant-ui/react@0.15.31` | 项目现有 toolkit 组合和消息渲染沿用同一 Assistant Runtime。插件通过已启用实例贡献命名 renderer。 |

同一个 `messageId` 的 `replace: true` 快照应携带该次渲染所需的完整操作。同一可见 Surface 的 `toolCallId` 为 `a2ui:<surfaceId>`，原始可重放操作在 `artifact.a2ui` 中。默认渲染必须保留该 artifact，标准输入的本地编辑、同路径联动与后续远端快照合并都依赖这条路径。按钮的 `a2ui:action` 应发起同一 Thread 的续跑，下一次请求读取 `forwardedProps.a2uiAction.userAction`。前端无需另设提交 URL。[assistant-ui 官方接入说明](https://www.assistant-ui.com/docs/tools/a2ui)

A2UI 走正式插件交付路径。旧 integration 仍从发行包中排除，并保留其升级测试用例。[现有 Generative UI 工厂](../../packages/plugins/src/generative-ui.ts) · [打包校验](../../scripts/verify-public-packages.mjs)

## 自定义组件的实测边界

本次用当前安装包在 Node 中运行公开 API，输入 v0.9 订单 Surface。最后一列描述本次观察到的结果。

| 输入 | 调用路径 | 结果 |
| --- | --- | --- |
| 标准 `Card → Text` | `applyA2uiOperations → surfaceToPresentToolCall` | 生成 `a2ui:order`，正文转换为标准展示节点。 |
| `Card → OrderBadge`，状态绑定到数据模型 | 重放 `artifact.a2ui`，调用 `convertSurfaceToUISpec(surface, { keepUnknownComponents: true })`，用已注册组件执行 React 静态渲染 | 默认转换会跳过 `OrderBadge`，但 artifact 保留原节点。在组件表中注册后，实际输出含 `<output>paid</output>`。 |
| 普通自定义节点 `OrderBadge` 直接作为根 | `surfaceToPresentToolCall` | 当前实现未生成消息部分，插件没有渲染入口。用标准 `Card` 或 `Column` 包住它即可沿用原协议。 |

另用 `Card → [Badge, Button]` 实测，默认转换跳过了 `Badge`，带 `keepUnknownComponents` 的转换保留了两个节点，按钮仍携带正确的 `a2ui:action`、`surfaceId` 和 `sourceComponentId`。这里验证到了转换结果，浏览器点击和后端接收属于后续验收。

| 当前 Surface 的内容 | 插件采用的展示路径 |
| --- | --- |
| 只有标准节点 | 完整传递原始 props 和 artifact 给官方实时 renderer。即使应用注册了业务组件，普通表单仍使用官方绑定。 |
| 标准根下有已注册的业务展示节点，可带普通确认或取消按钮 | 从本条消息的 artifact 重放 Surface，使用保留陌生节点的官方转换器，再用显式组件表渲染。新快照更新业务节点；动作端口可用并通过回传验收后，普通按钮可直接与业务组件同卡使用。 |
| 已注册的业务节点与实时输入在同一 Surface | 此混合 Surface 提示限制并只读展示。生产方可将业务组件与输入分为两个 Surface。标准输入 Surface 的最新值提交已经通过浏览器验证。 |

识别组件时用当前 A2UI 协议名。锁定版的 15 个标准名为 `Text`、`Image`、`Icon`、`Row`、`Column`、`List`、`Card`、`Divider`、`Button`、`TextField`、`CheckBox`、`ChoicePicker`、`DateTimeInput`、`Slider`、`Tabs`。最后一种混合限制针对 `TextField`、`CheckBox`、`ChoicePicker`、`DateTimeInput`、`Slider` 五类标准输入；自行实现的可编辑业务控件需要另验其值绑定。以当前 Surface 实际使用的节点作判断。呈现词表中的 `Badge` 仍需按协议扩展显式注册；`Column → Col` 等上游映射也不能用来判断陌生组件。扩展转换保留的陌生类型只允许命中项目注册表，防止隐式启用其余展示词表。按稳定的组件表和动作依赖缓存 renderer，避免流式快照反复构造 schema，并用输入焦点和业务组件内部状态验证挂载稳定性。[上游组件映射与绑定](https://www.assistant-ui.com/docs/tools/a2ui#component-mapping)

## 同一 Run 与按钮续跑的实际行为

实施前使用当时锁定的 `AgUiThreadController`、内存 Agent 和本仓库的 `ConversationOutgoingMessages` 重放三轮。表中第二轮所见的旧 user 消息重发已经修复。当前版本以出站请求和快照替换回归为准。

| 输入 | 实际行为与验收口径 |
| --- | --- |
| 同一 Run 内多次更新或删除同一 Surface | 以完整的活动快照替换同一快照条目。撤下的卡片失去提交资格，其他仍在消息中的卡片保留。 |
| 第一轮只返回订单卡，点击后第二轮返回同名确认卡 | 实测 Thread 中只有一条 user 消息，却有两条 assistant 消息，各含一个同 ID 的卡片。第二轮请求同时含 `a2uiAction.userAction` **和上一条 user 消息**。界面历史与实际出站请求要分别断言。 |
| 第三轮仅返回同名 `deleteSurface` | 实测旧卡仍各自在原消息中，第三条 assistant 消息内容为空。跨 Run 更新采用消息历史语义。若后端支持权威 `MESSAGES_SNAPSHOT`，按它与现有历史合并策略另验替换效果。 |

**动作端口与请求修正分别确认。** react-ag-ui 原生 Hook 读取当前 Runtime 实例的上下文，依赖已由 Runtime 持有。交互方案申请在既有 `/plugin-api` 暴露产品签名 `() => (action: Readonly<Record<string, unknown>>) => void`，由 Runtime 内部调用上游 Hook。新 Plugins 搭旧 Runtime 时应可加载：通过可选能力选择稳定的只读或可交互组件，在组件内部按 React 规则调用 Hook。用缺少导出的旧包在原生 ESM 和生产打包器各验证一次，以结果确定兼容写法。[Runtime 动作端口](../../packages/runtime/src/plugin-api/a2ui.ts) · [Runtime 声明策略](../../packages/runtime/scripts/public-declaration-policy.mjs)

出站问题的原因是上游导出历史时过滤 `a2ui:*`，纯卡片 assistant 消息随之消失。项目中间件取历史末尾的 user 消息发送。即使开放 Hook，这个行为仍会发生。建议单独批准针对 A2UI 续跑的最小兼容修正，按既有顺序核对请求路由、出站消息切片、Composer 请求组装。验收以最终请求为准：卡片独占回复和卡片加文本两种情况都只发送一次动作，无旧 user 消息重发，保留原工作流 endpoint、ctx、鉴权、已提交的业务参数和预览路由。普通文本、工具续跑和中断恢复继续通过回归。若严格保持当前请求机制，默认交付只读展示。[出站切片](../../packages/runtime/src/compatibility/conversation-outgoing-messages.ts) · [Thread 请求路由](../../packages/runtime/src/compatibility/conversation-request-routing.ts) · [Composer 请求组装](../../packages/plugins/src/composer-data/request-parts.ts)

**动作只绑定到当前可交互卡片。** 进入展示入口就校验 `a2ui:<surfaceId>`、可重放的 `artifact.a2ui` 和匹配的 Surface。普通 `present` 继续由宿主处理。当前卡片的回调仅接收匹配 `payload.surfaceId` 的 `a2ui:action`。显示和回调均使用当前 Thread 的可交互状态：卡片来自本轮实时活动、具备响应能力、Thread 空闲、该卡尚未被替换或删除。历史回看、运行中和缺少端口时显示只读；测试键盘、双击和自定义组件回调，确保按钮禁用与实际发送一致。当宿主已经注册 `present` 时，共存适配分别使用宿主和 A2UI 的渲染器。其他同名注册沿用原有诊断。[toolkit 组合器](../../packages/runtime/src/ui/runtime/plugins/plugin-conversation-toolkit.ts)

## 正式插件的交付位置

| 位置 | 实施项 |
| --- | --- |
| `packages/plugins/src/plugins/a2ui/` | 沿用 web-search 的 headless 定义。注册 `toolkit["artifact:present:a2ui"]` 为 backend、standalone，`Component` 返回 `null`。新增适配器、manifest、变更记录和应用层入口。应用只需添加插件即可加载样式。 |
| Plugins 的 `package.json` 与 `src/catalog/` | 在现有包增加 `./a2ui` 导出，按已有脚本同步类型入口。补齐 `plugin-delivery.json`、`package-plugins.ts` 的 manifest 表和 `public-component-contracts.json`，让 Creator 能发现组件注册方式、标准根约束与只读条件。 |
| Plugins 的 `resources/registry/`、`source-layout.json` | 参照同类正式插件增加 `items/plugin/a2ui/item.json`、registry、release 和规范源映射。公开组件、可移植快照与正式资源来自同一份实现。接管使用公开 `/generative-ui` 子路径，业务组件表保留在项目应用层。 |
| 发现与测试 | 官方资源表已有 `web-search` 等插件映射。按同一入口登记 `a2ui`；将裸 ID 的旧负例改为解析到正式插件的正例，继续断言旧 `integration/a2ui` 不可解析。Creator Mock 面板已接入 a2ui-interactive-order 与 a2ui-form-controls 两个官方场景，统一声明依赖 a2ui 插件并通过现有资源检查与安装入口启用。 |
| 样式与接管 | 默认入口自动带入已有作用域的 `generative-ui.css`。参考 chart-message 的 `projectFiles` 交付局部样式与 CSS 声明，共享词表样式维持单一来源。用包模式和接管模式分别验证样式导入、资源闭包与业务 Host reset；需要补保护时只匹配插件范围内的自有展示元素。 |
| 包边界 | 在 `verify-public-packages.mjs` 中按正式产物精确放行，保留旧 integration 和实验文件负例。在没有直接声明 Zod 的独立消费者中验证当前与旧 Runtime、组件类型推断、浏览器构建和源码接管。检查生成的公开声明、导入与 source-lock，沿用现有门禁。 |

插件停用时，Runtime 仍会解析上游合成的 tool-call。启用时由命名 renderer 展示；停用后的外观取决于 Host 已启用的 ToolTimeline、ToolGroup 和默认工具卡。现有 execution 投影仍可列出这些消息部分。测试分别检查画面、`executions` 和可否发动作。[官方资源表](../../packages/plugins/src/catalog/official-resource-registry.ts) · [时间线投影](../../packages/plugins/src/internal/tool-timeline-projection.ts) · [execution 投影](../../packages/runtime/src/compatibility/conversation-execution-projector.ts)

## 审阅后的实施顺序

1. **先交付展示与注册。** 在独立项目从 Creator 添加一个插件，验证标准卡、注册的 `OrderBadge` 与 `Badge`、服务端快照更新、非法参数局部降级、组件状态和开关。没有动作能力的环境明确只读。确认应用自有代码可独立构建。
2. **单独验收交互。** 维护者同意 Runtime 端口与请求兼容范围后，再走现有 AG-UI transport。覆盖表格中的三轮场景、纯卡片与带文本回复、同 Thread 的不同工作流 endpoint、重复点击、取消、历史卡片及双 Agent 隔离。检查最终请求体和次数，分别记录模拟与实际后端结果。
3. **验证混合卡片与交付。** 浏览器检查“业务徽标 + 确认按钮”的回传，以及标准输入联动和提交最新值；用含业务节点与五类输入的样例验收本地化提示和降级。验证无插件对照、旧 Runtime 只读、Host 样式、重新生成、源码接管和独立部署。普通 `present` 携带同名动作时不触发 A2UI 回传。
4. **运行现有检查。** 执行 `pnpm check:project-code`、`pnpm typecheck`、相关测试、`pnpm build`、`pnpm check:build`、`pnpm build:package`、`pnpm verify:package`、`pnpm check:package-integrity` 和 `pnpm check:release-metadata`。新增文案进入现有 locale 体系，验证 en-US / zh-CN，以及 `pnpm check:i18n`、`pnpm docs:locales:check`。资源路径覆盖 Windows 分隔符和解包路径，真实 Windows、浏览器和后端验收分别记录。

本次实现使用现有锁定依赖。Runtime 动作端口与续跑兼容属于 B 阶段已授权范围。
