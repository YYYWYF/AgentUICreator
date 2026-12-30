# 一事通登录研发验证记录

## P0 · defd8f95

本记录用于维护本仓库的测试边界，不复制到生成工程。实施任务以 T01–T37 跟踪，环境未核实时不宣称通过。

| 任务 | 本地证据 | 仍需验证 |
| --- | --- | --- |
| T01 | macOS，Node 24.22.2，pnpm 8.12.0。干净工作树 frozen install 后 ACP SDK 可导入，build:package 可产出五个包 | 本机无 Harness 可执行文件且未配置 manifestUrl，真实进程未启动 |
| T02 / D01 | 保留默认裸模式。受控 ACP 通过 CREATOR_ACP_BARE=0 显式启动，builtin 复用处理器。回归入口为 Creator 的 acp-client、acp-discovery、acp-policy、acp-mcp-server 与 creator-edit-context 测试 | 真实会话与用户入口联调 |
| T03 / D02 | creator-edit-context 对 main、AgentMount 和 Vite 配置的普通写入分别断言拒绝及内容不变。后续专用操作须逐次确认，禁止扩大普通写权限 | 并发、中断及撤回 |
| T04 / D03 | 示例框架 0.1.14。以 GET current-status、POST logout、returnCode 和 body.user_info 为样本，见 plugins/tests/support/yst-host.ts | 目标环境有效配置、基路径、登记地址、Cookie 及匿名拒绝 |
| T05 / D04 | 服务端托管优先。当前页、刷新后、新标签页分测，关闭原页后检查新页。凭据不进 Web Storage | 实际续期协议、轮换、过期与退出撤销尚需内网验证 |
| T06–T07 | Operator 的 yst-project 覆盖三种 Shell 与缺失、多选和未知来源。conversation-hook-application 已有账号先装与保留定制样本。测试 Host 使用独立标签、可控响应和虚构身份 | 接入后的临时消费工程、真实浏览器与 Windows |

基线已知问题包括 check:project-code 的已有格式差异、Plugins 的 web-component-element.test.tsx 类型错误，以及 Operator 中 platform 会话列表的 usePluginService 断言。新增失败应与基线逐项比对。构建会替换 Operator 产物，ACP 集成测试须在构建结束后执行。

## P1 · 官方插件与登录闭环

- T08–T17。沿用 auth.session 和 auth.gate 公开接口。重定向客户端直接实现这两个接口，保留密码提供者的投影与密码流程。共享类型与控制器提供可选能力，useYstUser 读当前用户的受限字段。
- 本地证据为 Plugins 构建及生成应用模板严格类型检查、yst-login / use-auth-session / packaged-foundation-delivery 共 45 项、Renderer 认证 9 项、Creator Dock 与预览 13 项，国际化检查无失败。使用模拟响应，尚未连接内网。
- D04 确认为优先服务端托管，允许仅当前页内存模式。M 在刷新和新页上过期后重新登录，不能计为跨页静默续期。默认配置不提取片段凭据。
- ACP 模拟进程的源码接管场景出现 OPERATOR_TIMEOUT，P4 在包构建结束后单独复测通过。

## P2 · 请求与续期

- T18–T25。项目 ystFetch 绑定同源应用请求，外部目标不参与会话复核。历史 transport 保留。数据源七个入口（含 stream）可独立传递凭据策略。Creator 通过后续的 Host 接入步骤绑定应用端点。
- 模拟测试覆盖并发 401、第三方与指定连接、轮换晚于退出、接收页退出标记、旧业务响应及历史凭据隔离。Plugins 登录和历史共 53 项通过。类型检查仅出现 P0 的七项 Web Component 诊断。
- 受保护业务的真实范围由目标工程确定。非标准上传、审批、评价入口需单独核实。同一 Host 中接入不同认证域应使用独立项目客户端配置，不能共用一个应用 Cookie。

## P3 · Creator 前端接入

- T26–T31。新增共享受控工具 connect_yst_login。只接受 preview 布尔值，不能传文件名、脚本或代理目标。复用 Operator 的官方插件启用、AppUIModel 事务、Creator 确认和撤回。标准 Host 支持 main、AgentMount、历史适配和已有开发代理。非标准入口、冲突的宿主用户、旧服务定义需要审阅，工具不替换它们。
- Creator 相关 111 项与 Operator 相关 12 项通过。临时独立工程通过确认、并发变更拒绝、撤回、重做和重复执行测试。用构建后的工具再次接入外部临时工程，移除 Creator 依赖后应用通过 TypeScript 和 Vite 构建。
- 工具只安装登录提供者。账号菜单使用既有布局工具按需放置，不强占用户位置。默认裸 ACP 保持不变，需使用受控会话。尚未使用真实 Harness 或内网模型验证自然语言调用。

## P4 · 本地交付验证与外部待验项

2026-12-28，在 macOS 的中文与空格路径创建临时 Platform 工程。使用实际构建的包、Creator 接入工具和独立 Vite 生产构建。前端工程不声明 Creator 包。为验证账号操作，在临时工程中单独放置官方 auth-account。浏览器使用本机回环地址及模拟响应，没有访问内网、真实凭据或真实账号。

| 验收 | 观察结果 |
| --- | --- |
| A02、A03、A04 | Chromium 从带查询参数与锚点的业务页进入，首次匿名一次导航，经模拟中心与回调返回。工作区恢复原地址，凭据片段已清除。菜单显示模拟姓名和前导零工号。Vitest 分测六类认证错误码、403、空响应、缺失用户、非 JSON 与离线 |
| A05 | 覆盖明确 Dock 启动、在途打开、缺失握手、模拟身份和生产忽略预览。预览请求省略凭据，多 Agent 流程验证了 fetch 选项。iframe 超时允许重载。真实 Workbench 与代理上游仍需联调 |
| A08 | 本地观察到服务端托管模式无刷新请求体、内存模式带刷新请求体。内存模式 F5 后凭 Cookie 继续访问，模拟 Cookie 过期后重新认证 |
| A09、A10 | 登录后新开同源标签页。在一页点击退出，另一页显示已退出，刷新后仍保持该状态。整个过程只有一次退出请求。主动重新登录后展示第二个模拟身份。迟到响应、失败重试另有单测 |
| C01–C04 | 受控工具对读写会话可见，禁止只读会话执行。确认差异后接入，重复执行不增加文件与实例。拒绝、并发冲突、撤回和重做有独立回归。早于入口的 HTML 脚本触发人工审阅 |

**复验入口**　先构建工作区，再运行下面的命令，避免运行中替换 Operator 产物。

```sh
pnpm build
pnpm --dir packages/plugins test tests/yst-login.test.ts tests/use-auth-session.test.tsx tests/project-conversation-data-source.test.ts tests/packaged-foundation-delivery.test.tsx
pnpm --dir packages/runtime test tests/multi-agent-ui.test.tsx
pnpm --dir packages/renderer test tests/auth-session.test.ts tests/auth-gate-integration.test.ts
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/yst-login.test.ts tests/creator-dock-refresh.test.ts tests/host-preview-reload.test.ts
pnpm --filter @za38.03/agent-ui-creator test:operator tests/plugin-enablement.test.ts tests/yst-project.test.ts
pnpm check:i18n
pnpm build:package
pnpm check:release-metadata
pnpm check:package-integrity
```

工作区构建、包构建、发布元数据、完整性与国际化检查通过。Creator、Operator、Runtime 类型检查通过。Plugins 类型检查仍为基线相同的七处 Web Component 诊断。项目代码检查与 P0 相比仅检查文件数增加，格式和未使用声明问题未增加。

**尚未完成真实验收**　A06–A10 的真实回调、实际 SDK、端点保护、跨页轮换、凭据撤销、真实双账号数据隔离，以及 A11 的读屏和主题、A12 的真实 Windows 与部署环境均需另行验证。目标工程的额外业务请求、非标准挂载点、早发脚本、已有认证需要逐个审阅。未发布。

## P5 · 本地评审与独立应用验收

2026-12-28，复查 P0–P4。本次使用临时 Platform 工程、虚构账号和回环地址。保留默认裸 ACP 行为，未接入后端工程，未发布。

| 场景 | 复验方法与观察 |
| --- | --- |
| T02、T29–T31 · 受控 Creator | 以 `CREATOR_ACP_BARE=0` 启动 Creator，测试进程按固定脚本调用 MCP，先预览再确认，批准后重新读取布局，在默认历史列表下方追加 `auth-account`。登录与账号各一份，撤回后入口和布局恢复原文。模型自主选工具、识别已有退出入口和生成后端短提示仍待真实 Harness 验证 |
| T17 · 账号操作 | Chrome 中账号名称和四位工号可见，Esc 收起、Enter 重开菜单，退出按钮获得焦点。服务端退出模拟返回 503，发起页刷新保留重试，另一页刷新保持已退出。重试成功后主动登录，显示第二个账号。403 不自动跳转，服务恢复后重试进入工作区 |
| T23 · 会话边界 | 回归测试先复现后修复并发 Agent 导航、未选中 Agent 抢占预览、A → B → A 旧历史回包、退出失败刷新丢失重试、浏览器前进后退缓存恢复漏检。应用内同源业务请求在会话尚未就绪、已锁定时中止。回跳默认只保留 threadId、view、item、q 和简单业务锚点，其他业务参数由项目在 bootstrap-callback.ts 的 returnQuery 中审阅配置 |
| T25 · 预览隔离 | 使用实际 Vite Dock 脚本和模拟面板通过 MessageChannel 握手。显式打开和无查询参数恢复展开均进入 Mock。Mock、指定后端及原应用切换中，7 次模拟历史请求都未向上游传 Cookie 或 Authorization，模拟 401 未触发应用登录。指定后端不支持复用应用身份。完整 Workbench 和真实上游待验 |
| 接入限制 | 通用添加路径不承担首次 Host 改造。辅助工具只处理标准 Host，缺少历史入口、出现额外脚本、已有请求或身份时需要人工核实。通用启用与密码登录冲突会提示处理。浮窗和嵌入仅使用宿主认证 |
| 临时依赖环境 | 独立临时工程首次校验未指定包管理器，系统 pnpm 11 尝试解析本地链接依赖，返回 committed_unverified。按仓库的 pnpm 8.12.0 重新生成工程后受控流程返回 success。未修改工作区依赖 |

补充复验入口如下。先完成包构建，再执行 Creator 集成测试。Renderer 需要使用包的 test 脚本准备源码视图。

```sh
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/acp-mcp-server.test.ts -t "controlled ACP confirms|bare"
pnpm --filter @za38.03/agent-ui-creator test:operator tests/plugin-enablement.test.ts tests/yst-project.test.ts tests/plugin-default-enablement.test.ts
pnpm --dir packages/renderer test tests/application-session-boundary.test.tsx tests/auth-session.test.ts tests/auth-gate-integration.test.ts tests/host-user-account.test.tsx
pnpm --dir packages/runtime exec vitest run tests/multi-agent.test.tsx tests/multi-agent-ui.test.tsx
```

内网 SDK、真实凭据轮换与撤销、跨账号服务端授权、非标准上传和审批、真实 Windows、读屏与部署仍需单独验收。模拟结果不能用于发布签收。

**本轮结果**　294 项定向测试通过，其中 Creator 145 项（含 2 项 ACP 串联测试）、Operator 17 项、Plugins 102 项、Renderer 13 项、Runtime 17 项。最终构建产物另起临时工程复测，受控 ACP 完成接入，未声明 Creator 依赖时 TypeScript 与 Vite 生产构建通过。生产浏览器回跳保留 item 与锚点，移除 creator-preview 和模拟身份字段。重新接入开发 Dock 后，指定后端只显示隔离说明，切回应用原连接恢复账号和历史请求。

包构建、发布元数据、包完整性、国际化、Creator 与 Operator 类型检查通过。Plugins 类型检查仍有 web-component-element.test.tsx 的 7 处 HTMLElement.config 错误。check:project-code 的格式差异与 3 处未使用声明同 P4。未跑全仓测试。

## P5.6　默认工作台接入与撤销

- 工作台点名一事通登录后显示本次工具入口。首次从 `/enable` 选择时只生成可编辑草稿。独立应用可发送，窗助手、嵌入式在菜单中提示沿用宿主登录。已安装插件的启停继续走原命令。
- 默认裸 ACP 和受控 ACP 分别缓存会话。接入前后的普通消息不附带 MCP，确认沿用原执行。只读模式不暴露写工具，HTTP MCP 不可用时中止并给出切换提示。工具选择不代表接入授权。
- 复现撤销后空插件目录影响重新接入。使用准备清单记录尚不存在的父目录，撤销只尝试移除本次创建的空目录。覆盖已有空目录、用户新增文件、未落盘的计划项、撤销后重新预览和重做。
- 开发态配置变更先写入，Dock 在 Vite 配置重启期间抑制旧模块图的重复刷新，避免浏览器在端口尚未重新监听时发出导航。新服务恢复正常热更新。模拟 Windows 盘符、中文空格路径与反斜杠。
- 复验使用固定脚本的 ACP 子进程。真实 Harness 自主选工具、内网认证和真实 Windows 仍待测试。生产应用不依赖这些开发态入口。

```sh
pnpm --filter @za38.03/agent-ui-creator exec vitest run --maxWorkers=1 tests/CreatorWorkbenchQuestion.test.tsx tests/CreatorWorkbenchTakeover.test.tsx tests/creator-dock-integration.test.ts tests/yst-login.test.ts
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/acp-mcp-server.test.ts -t 'ACP confirms YST|default ACP keeps'
pnpm --filter @za38.03/agent-ui-creator exec vitest run tests/creator-agent-runtime.test.ts -t 'newly created empty'
```

**复验结果**　macOS Chrome 在临时 Platform 工程中通过菜单和输入框发起接入。确认前核对入口与布局文件未变，批准后出现登录和账号各一个，静态验证通过。撤销后 Vite 自动重新连接，页面和 Dock 恢复，入口与布局逐字节还原。再次接入可见差异，选择取消后文件保持原样。临时工程未提供业务历史后端，历史数据未纳入本轮浏览器验收。

定向回归共覆盖 109 项。首轮 99 项中 3 项超时，串行复跑这 3 项和 3 项接入测试均通过。另有 5 项 Dock 集成和 5 项事务回归通过。五包构建、Creator 类型检查、国际化、发布元数据和包完整性检查通过。仓库代码质量检查仍报告既有 Plugins 格式差异和 3 处未使用声明，与 P5 输出一致。

## P5.7　评审修复与回归

- 接入失败时逐文件检查本次写入的内容。Operator 返回新文件的内容哈希，覆盖写入后、Creator 首次读取前发生的外部修改。保留冲突文件并提示路径，回滚其余可恢复文件。回归用例同时修改已有 Vite 配置和新建的插件定义。
- 内置 Agent 和 ACP 在接受“已接入”结论前重新核对接入计划。用超过 1 MB 的项目文件模拟通用项目指纹不可用，再还原入口文件，确认旧结论失效。
- 窗助手和嵌入式工作台对识别到的明确接入请求就地提示使用宿主登录。普通咨询仍可发送。文案识别只辅助交互，工具仍独立核实项目类型。
- 服务端续期返回 `AUTH0401` 时先复查会话。如果会话有效且状态接口未提供新有效期，保留原到期时间并在到期时复查。另覆盖子路径回跳、退出失败后重新登录、入口注释、Dock 关闭与预览切换。

**浏览器复验**　macOS Chrome 的临时窗助手工程中，接入请求触发 0 次 Agent 调用，下一次咨询只发送了该问题。独立应用在无 Creator 依赖下通过 TypeScript 检查和 Vite 生产构建。模拟 10 秒会话，约第 8 秒续期失败，复查仍有效，约第 10 秒复查失效后跳转登录。

**验证结果**　251 项定向测试通过，包括 Creator 123 项、ACP 4 项、Operator 17 项、Plugins 107 项。五包构建、发布元数据、包完整性、国际化、Creator 和 Operator 类型检查通过。Plugins 全量类型检查中的 7 处 `HTMLElement.config` 错误在 P5.6 单独复现。项目代码检查的 113 个格式差异和 3 处未使用声明与 P5.6 相同。未运行全仓测试，真实内网 SDK、真实 Harness 和 Windows 环境仍待验证。

## P6.1　统一接入 API

在 `7e19e587` 基础上拉取远端并 rebase，实施基线为 `13bb9bcf`。公开工程 API 复用 Operator 的应用模板、锁与 AppUIModel 事务。五个 Host 文件的检查和修改由同一层维护。Agent 只保留确认、取消、变更记录与恢复适配。

在临时工程验证无模型接入、单独补账号、重复运行、缺失回调导入、过期计划、并发保护和撤销重做。首轮测试读取了正在迁移的旧 Operator，重建后还发现代理写入过早触发了新建文件观察回调，已将 Host 和 Operator 观察分开。Creator 构建和两项类型检查通过，Creator 定向 39 项通过。仓库代码检查仍报告 Plugins 格式及未使用声明，Plugins 类型检查仍为 Web Component 的 7 项诊断。
Operator 定向 17 项通过。

## P6.2　已有工程 CLI
- 构建 Creator 后，yst-cli 和 scaffold-plugin-cli 共 27 项通过。覆盖账号选择、预览、授权、冲突、独立工程与双端目录，原插件子命令回归通过。Creator 类型检查、check:i18n 通过。
- 使用 dist/za38-cli.js 在带中文和空格的临时前端执行 dry-run、yes、重复执行。预览未创建登录目录，第二次应用无需修改。无 Creator 声明的前端通过 tsc --noEmit 和 Vite 生产构建。

## P6.3　官网与离线索引
- 对照实际 Plugins catalog、生成 definition、Hooks 与请求适配文件，临时前端加入手动注册与账号示例通过类型检查。pnpm docs:package、Creator 构建与类型检查通过。自动生成的资料同时同步了原有认证服务页。
- 修复迁移测试夹具遗漏的构建资源后，pnpm test:documentation 通过 17 项。creator-documentation 通过 14 项。仅复制 dist/documentation 后六个关键词均能定位 public:plugins/yst-login 并读到正文。

## P6.4　Creator 工具发现与权限
- 内置 Agent 复用统一输入类型，选中一事通工具的可写请求与 ACP 共用专项指导。只读与普通请求不注入。保留现有可编辑草稿和确认流程，未改变模型调用或压缩策略。
- Creator 构建、两项类型检查和 check:i18n 通过。yst-login、CreatorWorkbenchQuestion 全量共 35 项通过，专项筛选另含 ACP 两种模式的确认、账号合并接入、撤销及只读保护。使用模拟 ACP 客户端，未验证真实模型选工具与耗时。

## P6.5　新建独立工作台
- 初次尝试在生成后补装时，未安装依赖的工作台报 Workspace declaration integrity。改为 Bootstrap 一次选择模板、服务与布局，复用已有接入的布局算法和 Host 改动。在无安装包、刚生成官方 definition 的首次初始化中，使用同一模板目录的服务声明，避免漏掉会话、语言与主题服务。已有项目仍读取实际工程声明。
- 构建出的 za38 以 --template platform --auth yst-login --no-install -y 在中文空格路径生成。与已有工程接入结果对比，AppUIModel、服务、请求及注册表文件一致。移除 Creator 开发依赖，链接已安装前端依赖，tsc --noEmit、Vite 生产构建通过。
- Creator 构建和类型检查、Operator 类型检查、check:i18n、docs:package 通过。脚手架 5 组 93 项与 Operator 3 组 17 项通过。覆盖默认值、取消、非工作台、仅后端、已有 YAML、定制端口、init 与 generate 参数和后端夹具内容。后端进程使用测试替身。

## P6.6　交付回归

### 本地结果

在 macOS 使用 Node 24 和仓库锁定的 pnpm 运行。实施基线为 `13bb9bcf`，功能交付基准为 `bfc84c14`。P6.6 只更新等价性测试和验收记录。所有工程均为临时副本，三个示例 Host 保持原样。

| 验收 | 操作及证据 |
| --- | --- |
| A13–A16 | 新建登录模板作为参照，以同样的账号选择分别通过 CLI、公开 API、内置工具和模拟 ACP 接入。逐文件比较 AppUIModel、注册表、插件定义、认证服务、Hooks、历史与聊天请求、代理和入口。忽略模板语言占位符和换行差异。五组定向测试共 10 项通过。另跑 Creator 运行时、插件应用、脚手架前端和文档共 83 项通过 |
| 已有工程 | 构建出的 za38 先创建普通工作台，分两次执行 plugin add yst-login，先 --no-account 后 --with-account。布局与直接新建带账号的工作台相同。重跑无修改，增加早发脚本后 CLI 拒绝写入并定位 index.html |
| A17 | 独立工程去掉 Creator 开发依赖后类型检查和 Vite 生产构建通过。Chrome 访问带 view 及未批准查询参数的页面，模拟 AUTH0401 后只跳一次 login，回调恢复 view 并清理片段和额外字段。成功显示历史、姓名与工号。发送消息后收到模拟 AG-UI 流式回复 |
| A18 | 两个标签页中主动退出一页，另一页同步退出，刷新仍显示重新登录。服务端模式使用 10 秒会话，模拟 refresh 不可用后先复查会话，在实际过期后才跳登录。内存模式在临时账号组件调用 useYstUser 和 useAuthSession，首次续期成功，URL 与两种浏览器存储均无测试凭据。刷新后到期重登，账号 B 替换 A，页面无旧用户姓名 |
| A19 | Chrome 与开发服务器模拟延迟 Dock 脚本和带 creator-preview 参数的预览入口。握手前、Mock、connected 都没有请求 /api/auth，切到应用原连接才调用 current-status。此处模拟预览环境变化，未启动内网 Creator 服务。Plugins 认证、Hook、历史及交付相关 4 组 107 项通过，含预览隔离和业务请求不重放 |
| A20 | 生产资源文本扫描未发现 Creator 包名、Operator 源码路径、node:fs、node:child_process 或 Creator 密钥变量。CLI、手动绑定示例和离线文档验证见 P6.2、P6.3。文档工具测试 17 项通过 |

### 迁移复验

- 基于 `bfc84c14` 的压缩包为 6,490,669 字节。仅排除仓库根目录 website 和 design，包含锁文件、兼容记录、离线文档和源码。用中文空格目录解压，执行 `pnpm install --offline --frozen-lockfile`，复用本机依赖缓存。首次安装会提示尚未生成 Creator 的 bin 文件，构建后直接运行生成的 CLI 成功。
- 工作树和解压副本的 `pnpm build:package`、`pnpm check:release-metadata`、`pnpm check:package-integrity` 均通过。副本通过六词正文检索，使用 `za38 create <目录> --auth yst-login -y --no-install` 成功生成工作台。源码 ZIP 不含依赖缓存，首次安装仍需可用的包源或预热缓存。
- Creator 与 Operator 类型检查、check:i18n 通过。与拉取后基线逐字对照，`pnpm check:project-code` 仍报告 Plugins 格式差异和 3 个未使用声明，`pnpm --dir packages/plugins typecheck` 仍报告 web-component-element.test.tsx 中 7 个 HTMLElement.config 类型错误。未改动这些无关文件。

### 外部待验

A21–A23 保留待验。真实内置模型及 ACP 的自然语言工具选择、上下文压缩和耗时需要内网复测。Windows 真机、真实 SDK、浏览器 Cookie 策略、认证中心回调、后端注销和跨账号业务数据隔离尚未验证。后端脚手架本期未接入一事通。未发布或推送。
