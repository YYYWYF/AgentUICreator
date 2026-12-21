# 统一 Plugins 包、内置源码目录与按需源码托管

官方 49 个 Plugin 使用唯一无前缀 ID，由一个 `@za38.03/agent-ui-plugins` 包交付运行实现、catalog 和匹配源码快照。准确清单与应用合同来自 `packages/plugins/src/catalog/plugin-delivery.json`，不维护第二份官方身份列表。

五个公开包 Core、Renderer、Runtime、Plugins、Creator 独立版本。Creator Agent 位于 `packages/creator/src/agent`，Operator 位于同包 `operator`；用户只安装一个 Creator 开发工具包。Node 目录与源码操作由 Creator `/source-registry`、`/project/*` 提供，生产前端保持独立。见 [TypeScript 发行](../../packages/creator/docs/typescript-distribution.md)。

官方插件默认使用 npm 实现和项目薄应用层。支持接管的插件可在显式确认后提取源码，独立同步实现。Creator 暂停 A2UI 的接管和重新提取，定制使用应用层 `components`。Plugins 继续交付实现快照，已有接管记录的项目保留本地实现和同步能力。49 个插件的公开展示 props 已按 [统一约定](plugin-public-props.md)核对。

[统一更新中心](unified-update-center.md)支持只读兼容发现、累计/逐版本变更，以及沿用工程 npm/pnpm/Yarn/Bun 和 workspace 工作流的确认安装。源码合并结果单独确认。Creator 不以工程拓扑或兼容建议拒绝操作，不运行安装前/后的产物或工程验证，不自动回滚；用户自行检查结果。

## 独立源码子工程交付

Vue、HTML 与 React 16/17 宿主使用独立 React Agent UI 子工程。初始化确认计划展示所选插件、版本、依赖与源码维护责任，确认后一次提取所选插件完整实现并记录来源；桥接实现、入口、配置、事件与样式构建脚本也交付为本地源码。此模式是对下文默认 npm 交付的明确例外；原生 React 工程保持原有默认策略，旧项目不自动迁移。

子工程独立安装依赖并使用新版 Node；宿主可以保留 React 16 和 Node 16。Creator 安装在独立新版 Node 工具环境，不进入旧宿主依赖树。子工程的 `dev` 命令同时提供独立预览、监听构建和成功产物同步；`build` 生成含 React 与样式的 ESM JS 并更新已绑定宿主。普通开发与构建无需 Creator。失败、源码已变化、宿主资源手动修改或发布并发时，不覆盖上次成功产物。发布原生路径与逻辑路径分离，保持 Windows 支持。

Core、Renderer、Runtime 与跨插件 Context、Portal、语言层仍使用唯一 npm 实例；本地插件的实现同步继续独立审阅，npm 升级不覆盖实现、应用层或桥接。

## 1. 通用基础设施与应用配置

保持现有五个公开包，不新增包。Core 提供基础 Agent 契约，Renderer 保持纯布局语言与确定性渲染；Runtime 的独立 `/ui` 入口提供 AppUIModel 校验/编译、插件生命周期、服务注入、Slot 组合、前端工具协调、诊断及应用组装。正式 Conversation Adapter 不导入生成项目，也不因同包交付而接管插件组合职责。Plugins 提供官方能力插件、公开扩展接口、桥接源码模板和工具资产；Creator 负责开发期生成与受控修改。

Runtime 不依赖 Plugins npm 包，不选择或创建官方插件实现。`Runtime /contracts` 是 Plugin 契约的唯一实现；`/plugin-api` 拥有实例、服务、生命周期、共享会话 Context 和操作端口。旧 Plugins 契约及 Context 入口转导出同一实例，已有接管代码不会因此获得第二份 Context。纯展示组件的私有 Context 可随其完整实现交付。Runtime 自身的文案归 Runtime，其余插件文案归 Plugins；统一语言 Context 仍只有一份。

项目 `application/project-config.tsx` 显式调用 Plugins 的 `createDefaultAgentUIPresentation()`，选择 Surface、欢迎/空状态、编辑器、工具兜底、主题根和 Sidebar 等默认展示。Runtime 只渲染传入的组件端口。`createAgentUIProject` 自身不引入这些默认产品实现。源码接管包含插件实际使用的展示、辅助函数、样式和语言表；共享 Runtime/Context 保留 npm 唯一实例。

会话能力的当前边界如下。模板随 Plugins 包的资源交付，但初始化后复制到项目的文件属于项目，不等同于插件运行实现。

| 归属 | 文件或入口 | 当前职责 |
| --- | --- | --- |
| 项目模板 | `application/Agent.tsx` | 包装 Runtime，接收 Host 的 `conversationDataSource` 并转换为服务覆盖。 |
| 项目模板 | `services/conversations/data-source.ts`、`endpoint.ts` | 直接实现 list/get/delete/rename/archive/unarchive，拥有地址、鉴权、HTTP 请求与业务响应转换；每个 Agent 独立绑定地址和请求传输。 |
| 项目插件应用层 | `plugins/conversation-data-source/index.tsx`、`definition.ts` | 选择 npm 或接管后的数据源实现，传入项目配置并注册服务。 |
| 项目插件应用层 | `plugins/conversation-service/definition.ts` | 取得数据源，创建和注册会话服务及 ThreadBinding 工厂，启动刷新并负责清理。 |
| `conversation-data-source` 插件 | 能力入口 | 项目应用层注册项目数据源；npm 不提供 HTTP 工厂、默认路由或特定后端格式识别。 |
| `conversation-service` 插件 | 管理实现、契约与历史适配 | 拥有列表、详情缓存、刷新、选择及删除/重命名/归档管理，业务 DTO/DataSource 契约与 Schema，历史 `<think>` 兼容和空 assistant 过滤，以及通用 ThreadBinding 工厂。 |
| Runtime | 会话运行与通用接口 | 封装 assistant-ui 官方历史转换器，装载标准消息，管理 AG-UI 接入、消息与运行状态、发送/流式/恢复/取消，以及通用 ThreadBinding 桥接。共享 Context、Slot 组合与插件生命周期也仍属于 Runtime。 |

`conversation-service` 提供业务服务 `agent-ui.conversations` 和通用 `agent-ui.thread-binding` 工厂。Runtime 仅消费后者，不读取业务 DTO、不创建具体 ConversationService。直接调用 Runtime 的 `projectLangChainHistory()` 只执行官方转换；默认业务历史链先经过插件的兼容处理。会话管理实现可随插件显式接管；项目数据源方法始终属于应用代码，不随插件实现接管或源码同步变化。

项目直接编辑 `services/conversations/data-source.ts` 中的 `list/get/delete/rename/archive/unarchive` 方法，使用 fetch、Axios 或 SDK 请求并转换业务响应。`list()` 返回 `ConversationSummary[]`，`get()` 返回带 `history: { format: "langchain", messages }` 的 `ConversationDetail`；写操作成功无需返回值，失败抛错。npm 只保留统一数据源契约及校验，不再导出 HTTP 工厂、HTTP 配置类型或 checkpoint 响应 DTO，也不自动识别 `returnCode/body` 等后端格式。项目方法、连接配置及薄应用层均不纳入实现同步，npm 升级和实现同步不得覆盖。`Agent.conversationDataSource` 继续支持实例级数据源替换；预览地址、请求代理、取消信号和多 Agent 隔离沿用现有接线。不提供旧 HTTP 工厂或旧配置的兼容分支。

这次边界调整需要既有项目单独修改应用配置和导入：绑定 presentation、将旧 Runtime 会话服务导入改到 Plugins 的 `conversation-service` 入口，并让该能力插件提供 Thread binding。新增服务属于应用合同变化；更新中心必须继续报告需要应用迁移，不能把旧应用代码或已接管实现静默替换。独立版本和受评审的兼容组合仍生效，Runtime 不再因自身 dependencies 精确指定 Plugins 版本而要求联动发布。

新初始化不再复制 `runtime/`、`framework/`、默认会话展示组件、完整语言表、状态投影、默认 toolkit 或空事件/工具示例。Runtime `/ui` 的 `createAgentUIProject` 提供默认配置、资源绑定和最后有效组合的热更新保留；Plugins 提供共享会话 Surface、欢迎/空状态组件、完整默认语言和紧凑展示样式。默认 toolkit 为空；搜索文件示例仅通过 Plugins `/search-files-example` 显式启用，不会随初始化注册。前端工具和会话 integration 的生成文件在实际安装资源后才创建，生产构建通过显式 glob 导入这些确定的构建期输出，不进行运行时发现。

用户工程不再生成 `config.ts` 或导出 `agentUIConfig`。主题、语言、文案覆盖、欢迎内容、推荐问题、面板宽度、事件 Schema、附件/听写/反馈与适配器、历史数据源及额外集成可通过 React `Agent` props 传入；`styles.css` 提供本地样式覆盖，`app-ui.json` 继续拥有布局与语义组合，`plugins/*` 保留项目拥有的薄应用入口。`application/Agent.tsx` 和 `project-config.tsx` 绑定 npm 应用组装与生成资源。历史请求及后端转换直接位于项目数据源方法中；未显式传入数据源时，已启用的数据源插件绑定项目实现。其他业务服务继续按其公开适配接口接入。Host 数据源仅替换已启用提供插件的服务值，不绕过 AppUIModel 启用关系；每个 Agent 的配置与服务保持隔离。Creator 的功能编辑目标指向项目 Agent 应用入口；旧项目文件不被 npm 安装或模板同步擅自清理。

此调整用于新生成工程。既有工程的应用层、本地实现和来源记录 不自动删除或迁移，npm 升级不授权清理旧文件。工具内的契约入口引用同一 Runtime 实现，避免编译规则分叉。包的浏览器入口不导入 Creator、Node 工具、源码快照或 catalog 读取器。

新工程也不生成 `services/agent-ui-theme.ts` 和 `services/agent-ui-locale.ts` 转导出文件。会话状态、刷新、独立详情读取及 canonical Runtime 操作统一使用项目 `services/hooks/useConversations.ts`；读取状态不要求已有的会话操作作用域，执行导航和管理动作仍复用 canonical Runtime。认证继续使用项目 `services/hooks/useAuthSession.ts`。主题读取使用 Runtime `/ui` 的 `useTheme`；文案和语言值使用 Plugins 的 `useLocale`、`useLocaleCode`。主题、语言切换插件直接通过 `usePluginService` 取得已声明的现有服务，传给展示组件，不再额外包装操作 Hook。服务标识与类型从 Runtime 的公开 `ui/services/agent-ui-theme`、`ui/services/agent-ui-locale` 子路径导入。展示组件保留 service props 和公开的值/回调定制能力，纯订阅适配由 opt-in plugin-support 共享，不创建私有 Context。提供方的注册、恢复与清理由原生命周期管理。主题、语言和文案覆盖通过 `Agent` props 配置。已有工程的同名文件保留，不自动删除或改写。

输入触发器的通用服务标识、类型和 `createConversationCommandRegistry()` 由 Plugins 的 `/composer-triggers` 公开入口提供，新模板不再生成 `services/composer-triggers.ts`。注册表实例仍在项目插件的 setup 中按服务作用域创建；具体命令、执行回调和提及搜索请求由项目应用层配置。已有项目的同名文件与定制内容保留，不随 npm 升级自动迁移或删除。

@ 与 / 的项目来源直接定义候选项和 JSON 业务数据，不提供触发器级 `requestAdapter`。触发器保留正文引用，通过 Plugins 根入口或 `/composer-support` 的 `useComposer().setData` 记录原始选中项快照；命令快照排除 `execute`。选中项数据由 Composer 的可选 `requestAdapter({ request, pluginData, sources })` 统一组装到 forwardedProps，正文引用不因结构化参数而自动移除；未配置 Composer 适配器时沿用原有正文引用请求，不自动添加 @、/ 的外带字段。第三方插件复用同一个端口，不引用 Composer 实现。所有插件只通过 setData 提交一份 JSON，Composer 仅汇总为 pluginData；不再保存独立原始选择集合，不提供插件级请求适配器、默认外带字段或自动转发开关。引用和建议问题也通过同一个端口提交自身数据，业务映射仅在 Composer 最终适配器中完成。端口按 Thread、插件实例与命名子作用域隔离；正文引用和原生引用绑定只管理数据生命周期。默认 Markdown 引用由 Composer 能力层组装，最终适配器可修改正文及所有请求字段。最终适配器按 pluginData 的实际所有者键决定是否添加业务字段；未提交对应数据时不补空数组或 null，明确提交的空值保留原值。没有相关数据时保留已有请求与 Host 字段。Composer 返回最终请求后不再合并 forwardedProps。Composer 能力层拥有选择数据、原生 runConfig 提交快照、私有消息元数据绑定、引用正文转换和最终请求适配；它复用 assistant-ui 的原生消息、队列和编辑生命周期。Runtime 只定义可选的 `ConversationInputController` 接口，按实际 Thread 绑定、清理并调用应用选择的处理器；共享输入端口与会话 DOM 边界 Context 仅提供通用身份，不解释端口数据，不内置任何官方输入插件规则。内部数据先剥离，再执行最终适配器。队列、编辑重发、重试、工具续传及中断恢复使用对应轮次的快照；适配器每次实际请求均可决定最终参数。接入见 [提及搜索与快捷命令](../../website/docs/development/composer-sources.md)。

`createDefaultAgentUIPresentation()` 显式选择 Plugins 的 `createComposerInputController`，每个 Agent 创建一份控制器，内部按 Thread 隔离。直接使用底层 `ConversationRuntimeProvider` 时，可通过 `inputControllerFactory={createComposerInputController}` 接入；省略时 Runtime 不创建 Composer 数据能力，也不拼接引用正文。`useComposer`、Composer 数据类型和引用展示／清理 API 由 Plugins 提供，不再从 Runtime `/plugin-api` 导出。已有应用或已接管源码若直接使用这些旧 Runtime 导入，需要显式迁移到 Plugins 公共入口；npm 升级不自动改写项目文件或来源记录。

Composer 相关能力对外只提供 `useComposer`：`useComposer(name?)` 返回即时读取与操作句柄，不自动订阅草稿数据；`useComposer(selector, name?)` 按需订阅正文、附件、引用、结构化数据、运行和等待状态。选中值按 `Object.is` 比较，方法和 Thread/owner 生命周期保持原有归属。高级等待标识 `interruptKey` 位于 `getState()`；等待状态变化也通知同一订阅。最终 `requestAdapter` 只由 Composer 组件属性配置，注册和发送保护 Hook 保持内部实现。`getState()` 与 `subscribe()` 使用同一份快照；句柄和方法在同一 Thread 与调用方作用域内保持稳定。发送入口统一执行既有等待回复保护，附件继续委托原生适配器。所有实现位于 Plugins，Runtime 不识别这些输入规则。

`skills` 在 setup 中提供 `conversation.skills` Service，保存选择、取消并跟随现有 canonical Thread 的切换、发送和重置清理。`skills` 在 `triggers` 提供选择器，`skills-selection` 在 `beforeInput` 展示与移除选择，并声明对该 Service 的硬依赖。隐藏或卸载 UI 组件不销毁 Service；停用整个提供方时清理能力，依赖消费者随之失效。选择通过 `composer.setData({id,label})` 收集，来源的插件 ID、实例 ID 和可选用途名由 Composer 自动记录；不使用具名共享 key 或业务清理配置。普通 setData 只收集数据，不自动添加业务外带字段。新生成项目的 `plugins/composer/request-adapter.ts` 根据 `sources` 识别 skills 数据，默认生成 `forwardedProps.ctx.skill` 并保留 Host 其他字段；该文件属于项目应用层，用户可修改或删除映射，npm 升级和源码同步不覆盖它，最终返回后不补回默认字段。技能类型、解析及公开消息元数据转换属于 `skills`；默认 Presentation 显式接入通用消息数据适配接口，保持 `metadata.custom.skill`、请求 `metadata.skill` 与 LangChain `additional_kwargs.metadata.skill` 的持久化约定。Composer 冻结数据和来源，处理编辑、重试与恢复，不解释技能对象。两个插件按需添加，不默认加入初始化预设。既有工程需要显式迁移调用、服务声明与请求映射，npm 升级不改写 AppUIModel、应用层、已接管源码或来源记录。

服务相关 Hook 统一放在 `services/hooks/`，其下不再按会话、认证拆分子目录，作为项目拥有的 React 访问层。服务契约和实现不反向导入 Hook；插件内部交互 Hook 仍属于对应插件。新模板不创建根级 `hooks/` 目录，已有工程的旧路径与定制文件不自动搬迁或删除。

根样式与可选能力分开交付。新模板使用 `styles-base.css`，Plugin 子入口加载自己的预编译样式；完整 `styles.css` 服务直接 facade 消费者。Lexical 经 `/lexical` 及可选 peers 按需加载，目标工程自己拥有依赖。

业务页面需要共享会话操作、状态和用户展示时，使用 Runtime 公开的 `AgentUIProvider` 与 Hooks。Provider 或 `Agent.user` 提供的 profile 只影响展示，不等于业务认证；业务登录与鉴权仍由 Host 服务负责。

## 2. 项目外壳

悬浮球、展开收起、面板定位、动画和响应式外观属于用户产品。Bootstrap 根据所选 Mode，只把对应的 Shell 组件及 `<mode>-shell.css` 初始化到 `application/shell/`，不生成其余两种组件或 `ModeShell`。三种外壳在 catalog 中分别由 `foundation/shell-assistant`、`foundation/shell-embedded`、`foundation/shell-platform` 拥有，Preset 只选择其中一项。`runtime-config.generated.ts` 静态导出所选组件为 `ProjectShell`；`application/project-config.tsx` 直接传入 `Shell: ProjectShell`，运行时没有模式路由。这些文件是项目应用代码，不是 Plugin 源码接管对象，也不属于 npm Runtime 的实现。普通定制直接编辑这些组件和样式；初始化之后的 npm 升级和实现同步不得覆盖它们。

Runtime 提供 `AgentUIShellProps` 与可选项目 `Shell` 组件接口；未传入时内联渲染，不生成悬浮按钮。`Agent.assistantPanelWidth` 继续作为参数传给项目 Shell，默认面板宽度及视口约束归模板。Runtime 保留会话连接、Plugin 服务生命周期和 Slot 组合；Shell 在这些 Provider 内渲染，但关闭面板仅隐藏内容，不能卸载子树。AppUIModel 继续只定义壳内布局与语义组合。

Mode 只用于 Creator 初始化时选择固定模板。新工程的 `.agent-ui/project.json` 只保存 `sourceRoot`，生成的 `runtime-config.generated.ts` 只静态导出 `ProjectShell`，不生成 `agentUIRuntimeConfig`、产品 `mode` 字段、`ModeShell` 或模式切换逻辑。Runtime 的项目配置与 `AgentUIShellProps` 不接收产品 Mode；Shell 通过可选 `surfaceRef` 登记实际可观测的 DOM 容器，Runtime 关联当前组合 hash 并发布观测，不猜测父节点或设置模式相关尺寸。Assistant 只在展开时登记 Panel，收起时取消登记但保持 children 挂载；重新展开后重新发布当前组合。未提供 Shell 时使用无产品样式的普通容器，不按产品形态分支。

Creator/Operator 后续所需的模板来源和工作区策略，从已有 source-lock 中唯一的 `foundation/shell-*` 来源记录解析，仅用于工具，不写回项目 Mode 或传入生产 Runtime。已有带 Mode 的项目元数据继续读取且不自动改写；缺失或冲突的固定 Shell 来源必须明确报错，不能猜测模板。Web Component 沿用生产工程显式绑定的 Shell，不通过强制 `embedded` 改变外部形态；需要其他容器时单独修改项目绑定。

不自动迁移旧工程。已有本地 Shell 保持原样；使用旧 npm 内置 Shell 的工程若升级至这一接口，需要单独迁移到项目 Shell 并绑定组件，不能把升级视为文件迁移授权。

## 3. 项目应用层

每个官方插件在用户工程中保留一个很薄的、用户拥有的应用层。默认直接引用 npm 包的公开组件，不复制官方实现；需要定制时，Creator 在这层 JSX 中传明确的 props、组合公开子组件、替换 renderer 或使用公开扩展 API。普通插件不提供通用 children 配置，仅 Runtime 分组和原生编辑器扩展保留必要的内容组合契约。只有这些方式无法满足需求且确实需要修改实现时，才询问用户是否接管当前安装版本的源码。应用层的创建和普通修改不是源码接管，不需要接管确认。

AppUIModel 仅负责布局、实例身份、启停和语义组合，不负责 React props、renderer 或上游基础组件配置。现有实例字段保持兼容，本决策不直接删除现有 JSON 字段或修改 Schema。

用户应用层与可接管的实现源码是两个所有权和更新边界：包升级、快照提取及实现源码三方合并均不得覆盖用户应用层。接管仅切换其实现引用，保留已有 props、组合及插件身份。此目标替代本文旧的“注册表在 npm 定义与本地定义之间直接切换”方式；当前 catalog 声明的官方插件已按此实现，兼容旧目录接管仍保留原路径。

## 4. Canonical 实现、元数据与构建

| 位置 | 职责 |
| --- | --- |
| `packages/plugins/src/plugins/<id>/upstream/` | 插件专属、未修改的上游展示源码 |
| `src/plugins/<id>/adapters/presentation/` | 产品展示、投影与本地化适配 |
| `src/plugins/<id>/adapters/project/` | 将项目服务和作用域数据传给插件的代码模板 |
| 插件的 application / definition / component 适配 | 默认 npm 入口、可提取实现与项目薄层合同 |
| `src/plugins/<id>/plugin.json`、`CHANGELOG.json` | 唯一插件 manifest 与变更记录 |
| `src/shared/` | 共享 upstream、产品适配和来源记录的单一 owner |
| `src/catalog/plugin-delivery.json` | 构建入口、应用模板、消息注册、Host 绑定和提取配方 |
| `source-layout.json` | canonical 文件与生成兼容视图的映射 |
| `resources/registry/` | foundation、integration、业务示例等资源描述 |

除首行外的缩写路径均相对于 `packages/plugins/`。`dist/catalog.json`、`dist/sources/`、`dist/resources/registry/` 与运行入口由这些 owner 生成，不手工修改。资源合同中的 `manifest.json` / `changelog.json` 视图不成为第二份权威元数据。

`src/internal/vendor-generated/assistant-ui`、`adapters-generated/assistant-ui` 和资源模板兼容路径是生成视图；编辑 canonical owner，上游同步须把审阅后的变更与删除写回 owner。共享 upstream 来源在 `src/shared/upstream/assistant-ui/`，按每个文件的 provenance 校验，不用一个来源 revision 代替全部适配记录。

浏览器入口不导入源码快照、catalog 读取器、Node fs/crypto、Operator 或 Creator。工具从目标项目实际安装的 Plugins 读取资产，而不是工具自身安装树。单 tarball 包含开发资产，不代表浏览器应该打包这些资产。

## 5. 应用层的组件配置与 Slot 组合

项目 Registry 始终解析本地 definition/application。默认薄层引用 npm 公开组件，以 JSX 传 props、renderers 并使用公开组合 API；实现接管后只切换对应 import，现有组合保持。薄层不是实现复制，不代表用户已同意接管。

应用层可以在本地 manifest 中新增语义子 Slot，并在自己的组件中显式渲染、在本地 definition 中暴露同一合同。这是应用层组合扩展，不需要接管 npm 实现。工具以准确安装包的身份和既有 Slot 合同为基础，仅合入本地新增 Slot；扩展时不得删除或覆盖包已有 Slot。npm 组件的透传仅证明包原有 Slot，新 Slot 必须由应用层实际调用 `renderSlot` / `renderScopedSlot`。这些应用文件不进入实现同步；升级造成既有合同不兼容时单独迁移应用层。

常用样式直接使用 `className`、`style`；折叠区域使用 `expanded`、`defaultExpanded`、`onExpandedChange`。只有真实独立子组件保留 `inputProps`、`buttonProps` 等对象；细部样式由组件对应的 `classNames` / `styles` 提供。具体属性由安装版本类型与 [逐插件 props](plugin-public-props.md)定义。

- 作用域 renderer 从既有 Host scope 取得 group、tool、children 等，通过 props 传给 npm 或本地实现，不复制 Context。
- Headless 消息插件留在 `applicationPlugins`，保留 `toolkit` / `dataMessageUIs` 的 kind/name 和本地 renderer，`Component` 返回 null。不能生成只有 Component 的空定义。
- `chart-message` 保留 `chart` 注册及 CSS/类型声明闭包；来源、检索与搜索保留实际数据投影、展示数量/DOM props 和统一 `searchTools` locale，不暴露 key 重置与重复数据覆盖。
- `job-progress-message` 从已有 Runtime 读取 state/abortRun，以 props 桥接；不复制状态 Context。
- `tool-result` 保留审批、中断、错误、重试和焦点恢复。`transient-assistant-messages` 只托管展示，临时消息 store、订阅和锚点仍共享 npm 实例，不写历史或 Agent 请求。
- Host 绑定应用来自安装 catalog 中通过完整性检查的模板。provider `bindSetup` 使用已有 Host service context 并保留 cleanup；共享 auth 声明仅在缺失时初始化，不纳入实现同步。业务连接、鉴权配置与 identity 内容归应用层。
- 可选 Lexical 保持在 `/lexical` 后，保留原生 input/composition props，不强制所有项目安装编辑器。

应用合同 hash 覆盖组件、scope、注册、Runtime 桥接、services、hostBindings 与 RailAction；不兼容时报告 `PLUGIN_SOURCE_APPLICATION_API_CHANGED`，应用迁移单独处理。源码合并不得自动改写薄层路由。

## 6. 首次源码接管

Creator 先用 AppUIModel 和应用层公开 props/组合。确需修改内部实现时，`takeover_plugin_source` 通过 Operator 的 `plan_plugin_source_takeover` 读取工程实际 Plugins 包，展示指定插件的维护责任与切换范围，并通过真实 human-input 中断取得同意。内部计划绑定实际版本、catalog 摘要、源码/运行文件、受影响实例和工程状态；模型不能自行传入 approval 作为授权。

用户也可在 Creator 执行确定性命令 `/takeover` 或 `/takeover <pluginId>`，选择已有应用层或接管记录的官方插件，不启动模型。Host 保存具体安装版本的计划，展示文件、依赖、实例和引用切换范围；确认只提交绑定工程、插件和有效期的一次性计划标识。执行复用原有源码提取事务、Creator 写入保护和 Operator 工程锁。旧归属记录不阻止再次提取；源码被用户删除后可重新接管。写入目标目录已存在时，确认提示明确列出目录并告知将覆盖同名源码文件，确认后写入安装包快照，不增加项目文件登记或历史源码校验；其他文件保留。应用层已有参数和组合保留，已指向本地实现的引用无需再次切换。计划变化时重新确认，不自动采用新版本。

拒绝或未答复时零实现写入。答案绑定计划 hash，恢复后包或工程变化使决定失效。内部 apply 再次检查计划，在临时工程生成注册后事务提交，不要求 build 脚本，也不自动运行 typecheck/build/test；用户自行检查工程。缺失依赖文件、快照或运行摘要时报告具体错误。共享 API 的数字版本差异仅提供参考，不拒绝规划或执行；实际缺失 API 和源码检查失败分别报告。

```text
<sourceRoot>/plugins/<id>/
├── application.json       # 应用层与实现来源绑定
├── definition.ts          # 插件注册、身份声明、服务注册与消息渲染器配置
├── manifest.json          # 项目应用层声明
├── index.tsx              # 项目 props / renderers / 公开组件组合
└── source/                # 同意后提取的实现；独立同步范围
    ├── adapters/
    └── ...                # 完整配方声明的样式、类型、manifest、来源等
<metadataRoot>/plugin-ownership.json
```

实际 source 闭包由 catalog 指定，不能臆造所有插件都含相同目录。接管同时提取该插件实际消费的展示组件、展示辅助代码、局部交互与配套样式。`adapters/` 保留插件入口实现，`presentation/` 保存所需产品展示模块，`upstream/` 保存未修改的上游展示源码及其原有相对目录。所有文件位于该插件自己的 `source/` 子树；A、B 消费同一个官方按钮时，各自取得独立快照，修改或同步 A 不改写 B。官方仓库仍由 canonical owner 维护唯一实现，构建生成快照，不维护第二套官方组件源码。

Composer 的主体、队列、textarea、附件和提示按钮，以及其他插件使用的折叠、推理、Markdown、图片、对话框等展示模块按实际依赖闭包提取。纯展示 props 类型随实现保存；组件内部私有的预览/折叠 Context 可以随完整组件一起提取。会话 Runtime、Host/Composer 共享 Context、消息/工具状态、发送和审批操作、共享 transient store 和 locale/Portal Context 仍从同一个 Runtime npm 实例读取。主题根的实际展示随 theme-provider 接管，Portal Context 不复制。只提取混合模块中所需的展示声明和局部辅助函数，不复制 facade 全部实现或 Runtime Provider。保留 `/composer-support` 和 `/plugin-support`（API 1）的旧导出以兼容已有接管项目；新快照根据实际导出身份将共享接口指向 Runtime，其余展示与辅助实现按闭包交付，不按 `use`、`create` 等名称前缀推断归属。

`takeover.requiredDependencies` 来自实际源码 import 与安装包的依赖声明。计划列出需要新增或恢复的直接依赖，用户确认后通过原包管理器准备，不静默升级冲突依赖；记录 React、assistant-ui 与可选编辑器的实际解析位置供参考，不因不同的 Context 实例拒绝源码操作。依赖准备与源码事务分阶段：准备完成后重新验证包身份和受保护源码，随后生成注册并提交源码，不运行工程检查。实际源码写入失败会保留已准备依赖；不得把源码事务失败说成依赖也已撤销。

源码快照包含预编译展示 utility CSS、所需产品 CSS 与 CSS 声明，保持现有主题变量和 Portal 边界；提取的展示样式不因接管新增 Creator 或 Tailwind 编译器要求，工程既有样式构建流程保持。新的样式定制使用项目自己的样式工具。第三方 UI/Markdown 引擎继续是项目 npm 依赖，语言字典与主题基础仍共享，不承诺冻结所有第三方行为。

机械切换 import 必须保留 CRLF、现有 JSX/props、Plugin/实例 ID、AppUIModel、服务与语义 Slot。包模式合同来自准确安装包；成功接管后本地 manifest 和服务声明是权威，同 ID 不得双重注册。本地实现丢失时明确报错，不自动切回 npm。

接管同意仅覆盖该插件。已有成功接管后的普通适配修改无需重新接管，但仍先尝试应用层，不允许把 vendor 当作普通可编辑代码。npm 共享行为仍可能变化，不能承诺本地实现使全部运行效果冻结。

## 7. 当前源码与来源记录

用户项目磁盘上的当前代码是事实来源，包括用户手工替换、手动升级和其他 Agent 的修改。Creator 不保存或校验项目实现的历史 BASE，不把当前文件与历史 SHA-256 不同视为异常，不要求恢复到导入时的目录或内容。

`plugin-ownership.json` 按 Plugin ID 保存源码归属、接管时准确的 npm 包版本和插件版本、批准计划、catalog 来源、origin 映射、sharedApis 和应用合同信息。版本记录说明导入来源，不证明当前代码仍等于该版本。更新页读取当前实现 manifest 的版本，不能用旧接管记录覆盖用户当前声明。

`source-lock.json` 保留源码根、资源导入路径、固定 Shell 来源和可用的导入版本信息。文件路径只作为导入记录，文件值不再保存 SHA-256；当前代码可以自行修改、重命名或删除。旧哈希和旧 ownership BASE 在读取时忽略，不检查其完整性，也不为读取而自动改写项目元数据。

源码、Registry、ownership 和 source-lock 仍通过持久事务一起提交。目标安装包及其 catalog、快照的完整性检查，与本次写入的路径范围、确认、取消、并发保护和失败恢复继续保留；这些检查不判断用户源码是否与历史版本一致。

## 8. 按当前实现同步

Creator 更新页通过 `OwnedPluginUpdateService` 使用 `/project/dev` 的 `planPluginSourceSync` / `syncPluginSource`。目标新版来自项目实际安装 Plugins 的快照；计划只包含当前实现文件与目标文件，不读取历史发行或 BASE。当前实现树中由用户或其他 Agent 新增的文件也必须进入计划。

更新由用户明确选择。当前文件与目标不同，需要结合当前代码、目标实现及变更说明准备用户需要的修改，不能推断当前文件是未修改的官方原版，也不能直接重置为模板。项目独有文件默认保留；删除文件须在具体计划和合并结果中明确表达。现有依赖源码不随另一资源的安装被覆盖。

应用层、Shell、业务连接、AppUIModel 与共享服务声明不进入实现同步。实际 API 适配另行处理，旧合同摘要不同本身不阻止读取和合并当前实现。单次同步按一个已接管插件处理。

Creator 或其他编辑器完成合并后，用户在更新页明确确认当前结果，即可提交同步及来源记录；可以选择保留当前文件，不需要通过相对历史原版的差异来证明冲突已解决。过程中应用层或目标包发生并发变化时重新生成计划。工程检查由用户自行执行，不作为完成同步的门槛。

npm 安装和源码同步保持独立。npm 升级、重新初始化或发现同 ID 不授权覆盖本地代码、改写引用或补记接管授权。写入失败或取消按本次事务恢复，保留此前已存在的用户修改；不做历史源码基线恢复。

## 9. 默认组合与正式插件

三种初始化模板使用同一组 22 个启用插件；全部官方插件共 46 个，其余 24 个按需启用。embedded 复用 assistant 组合。默认表见 [插件启用情况](../../website/docs/plugins/default-plugins.md)。

`conversation-thread-list` 提供列表、搜索、归档及管理操作，历史列表实现保持独立。`navigation-menu` 提供默认、可扩展的新建会话动作项；Platform 将其放在侧栏菜单首项，Assistant/Embedded 在右上角使用图标菜单。Platform 的身份、菜单、会话列表是 Column 内的同级 Slot；外层 Panel 管理宽度和手动折叠，Row 只排列区域，默认不启用响应式抽屉；菜单不提供身份或列表子插槽。初始化选择对应应用层组合，新建操作委托 canonical Conversation Runtime；视图项继续通过 Stack Service 切换。菜单不为新建动作创建独立视图或 Runtime。是否组合、顺序和区域尺寸归 AppUIModel；`showSearch`、`showArchived`、`itemProps.actions` 等留在应用 JSX。

`response-footer` 是唯一回复底部插件，使用 `assistantResponseFooter`，每轮完整回复仅在最后一条 assistant 消息下渲染一次；复制、导出、重新生成和分支保留整轮 scope。官方目录不提供重复 `assistant-ui-*` 或 `message-footer` 身份；已有项目源码与来源记录不因此被清理。

`tool-result` 是唯一公开的工具卡片插件，默认用于 `conversation-surface.toolFallback`，统一展示参数、状态、错误、审批、中断与文本、图片、音频、视频和文档结果。内部按场景拆为普通模块，不增加 AppUIModel 子插槽或独立子插件。`tool-fallback` 不再作为独立插件、npm 子路径或第二套公开卡片组件交付；上游同名文件及既有 DOM/作用域标识保持原样。已有使用旧插件 ID 或公开组件的项目需要显式迁移导入与应用配置，安装升级不删除或改写其应用层、本地实现和来源记录。专用工具 renderer 优先；该语义位置只选一个 fallback。`file` 来源须应用 resolver，不猜测提供方标识为 URL。

`ask-user-question` 是按需 Human Tool 插件，工具名 `ask_user_question`。单选、多选、文本及多步参数和答案校验由 presentation contract 唯一持有。应用模板保留 human 注册、Schema 与 renderer；Runtime 拥有权限、addResult 和续答。共享 `humanQuestion` locale 提供中英文，Mock 引用正式资源，不再交付问答 demo 资源。

`locale-switch` 按需启用，消费 `locale-provider` 的统一服务。当前语言与切换回调通过 Agent props，默认中文，不生成另一套字典或状态。

## 10. 模板与业务示例

初始化只为 AppUIModel 实际引用的插件生成薄应用层，保留必要的服务提供者与消息注册。后续添加插件时按需生成对应入口；已有项目文件不因重新生成 Registry 被删除或覆盖。纯 npm 目录中尚未使用的插件不要求项目预先声明其业务服务。

`conversation-suggestions.items` 接收动态业务问题及可选标题、说明，仍属于数据与组件组合扩展；省略时沿用会话建议，空数组不显示。通用 Runtime 默认业务建议为空。新模板将默认欢迎语与三条示例文案集中在 `application/locales.ts` 的 `conversation` / `starterSuggestions`，由 `application/project-config.tsx` 绑定。`getConversationStarterSuggestions(locale, resolvedMessages)` 只组织数量与顺序，Runtime 传入合并后的 locale 文案。Agent 不再提供重复的 welcome/suggestions 属性；Host 通过 locales 按字段覆盖。AppUIModel 不保存文案 props。

公开 API 按[逐插件 props 约定](plugin-public-props.md)统一：常用整体样式直接使用 `className`、`style`；检索卡片直接提供 `title`、展开状态与 `renderContent`，问答通过统一文案域定制文案并提供整体样式。不为所有内部元素增加独立参数。数据解析、答复权限、历史只读与续答生命周期保持在原组件和 Runtime 中。

弹窗、表单等 `demo/*` 资源是一次性导入的业务起点。文件按资源清单进入项目 `plugins/`、`services/` 等目录，导入后归项目维护，不属于官方插件实现接管，也没有实现 BASE 或官方源码同步。`source-lock.json.examples` 仅记录已导入文件的逻辑路径；读取旧 `items` 中 Demo 哈希时转为路径记录，保留项目文件。之后的 npm 升级或示例模板变化不更新业务代码、增删其文件或要求它跟随新版示例依赖。其他导入资源也只保留路径和来源信息，不校验历史源码哈希。

生成 Agent 的 `onLocaleChange` 向受控 Host 报告服务中的语言变化；示例 Host 用此回调同步页面文案，移除原来的 Host LocalePicker。未传 locale 的工程继续由语言服务驱动；传入固定 locale 的 Host 保留受控行为。


## 11. 验证与当前支持范围

发行和变更验证应覆盖：运行产物与快照同源、catalog/包身份、公开类型与运行转发、无同 ID 双注册、未经同意零接管写入、过期计划拒绝、完整文件/依赖闭包、无历史基线的当前源码合并、应用层/实例/语义 Slot 保留、共享 API 兼容、采用失败恢复及独立生产构建。源码存在或按钮可点击不能替代验证证据。

Windows 使用 native path 读写，manifest/归属与归档比较使用规范化逻辑路径，文件 URL 使用 `fileURLToPath` / `pathToFileURL`，进程调用使用跨平台 helper。检查 CRLF、大小写、路径穿越、文件占用和恢复，真实 Windows 结果单独报告。

已有项目保留当前结构、实现与来源记录。公开 API 以实际安装包声明和目标工程验证为准；主动源码更新读取当前实现与目标新版。可选 JSON Generative UI 见 [公开集成](generative-ui-integration.md)，依赖安装支持范围见 [统一更新中心](unified-update-center.md)。

## Hook 读取与订阅

领域 Hook 采用统一调用约定：无 selector 获取当前作用域的 `getSnapshot()`、`subscribe()` 和操作句柄；传 selector 按选中值更新组件。线程和服务身份的绑定、注册与清理继续由现有生命周期管理，不创建第二份业务状态。`useComposer`、`useConversations`、`useAuthSession`、`useSkillSelection`、回复与临时消息入口遵循此约定。Runtime 使用 `useAgentRuntime`，Host 与多 Agent 分别使用 `useAgent`、`useAgents`；领域与作用域保持独立。

通用 `usePluginService(name)` 获取已声明的服务，`usePluginService(service, selector, fallback?)` 订阅其选中值。服务实例作为参数时不创建服务或 Context；缺失服务使用显式 fallback。旧项目的应用层、Hook 和来源记录 仍只通过显式迁移更新。
