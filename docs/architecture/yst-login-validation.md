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
