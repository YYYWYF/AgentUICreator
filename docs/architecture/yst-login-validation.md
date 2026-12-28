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
- ACP 模拟进程的源码接管场景出现 OPERATOR_TIMEOUT，独立于登录功能，后续单独复测。

## P2 · 请求与续期

- T18–T25。项目 ystFetch 绑定同源应用请求，外部目标不参与会话复核。历史 transport 保留。数据源七个入口（含 stream）可独立传递凭据策略。Creator 通过后续的 Host 接入步骤绑定应用端点。
- 模拟测试覆盖并发 401、第三方与指定连接、轮换晚于退出、接收页退出标记、旧业务响应及历史凭据隔离。Plugins 登录和历史共 53 项通过。类型检查仅出现 P0 的七项 Web Component 诊断。
- 受保护业务的真实范围由目标工程确定。非标准上传、审批、评价入口需单独核实。同一 Host 中接入不同认证域应使用独立项目客户端配置，不能共用一个应用 Cookie。

## P3 · Creator 前端接入

- T26–T31。新增共享受控工具 connect_yst_login。只接受 preview 布尔值，不能传文件名、脚本或代理目标。复用 Operator 的官方插件启用、AppUIModel 事务、Creator 确认和撤回。标准 Host 支持 main、AgentMount、历史适配和已有开发代理。非标准入口、冲突的宿主用户、旧服务定义需要审阅，工具不替换它们。
- Creator 相关 111 项与 Operator 相关 12 项通过。临时独立工程通过确认、并发变更拒绝、撤回、重做和重复执行测试。用构建后的工具再次接入外部临时工程，移除 Creator 依赖后应用通过 TypeScript 和 Vite 构建。
- 工具只安装登录提供者。账号菜单使用既有布局工具按需放置，不强占用户位置。默认裸 ACP 保持不变，需使用受控会话。尚未使用真实 Harness 或内网模型验证自然语言调用。
