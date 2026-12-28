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
