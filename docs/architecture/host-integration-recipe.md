# Host-owned Integration Recipe

Creator 定制的生产前端是 React。Vue、HTML 等 Host 通过 Web Component 消费编译产物；不生成原生 Vue Plugin，不把消费者目录当成可直接编辑的 React 实现。

## 计划与执行

Host 通过 plan_agent_ui_integration、apply_agent_ui_integration、prepare_agent_ui_integration_asset 和 verify_agent_ui_integration 工具提供 canonical recipe。内部实现位于 `packages/creator/operator/src/project/integration-recipe.ts`；具体参数来自当前 Project Control 合同，不在提示词中复制代码。

规划只读，明确目标、生产工程与消费者、必要文件、编译资源及当前状态。用户确认具体方案后，由 Host 受控入口执行；普通问答或手动接入指南不直接写业务工程。模型不猜测 Host framework、重建 recipe 或执行任意安装命令。

缺少编译资源时，准备入口只处理方案指定的资源，不等于应用已接入。检查使用原方案和当前文件，不把历史 ready 状态当成本次验证。

## React producer 与消费者

Vue、HTML 与 React 16/17 Host 的初始化准备单独的 React producer（默认 agent-ui/），先展示实际安装与依赖方案。producer 拥有自己的依赖、AppUIModel、Plugin 源码和 dev/test/typecheck/build 脚本。

Host 的 .agent-ui/producer.json 与 producer 的 .agent-ui/consumer.json 记录相互绑定。Creator Dock 保留 Host workspace 身份，但插件编辑、更新和源码所有权针对 React producer。凭据沿用 Host 实际配置，不复制进应用源码。

producer 的 `dev` 命令提供独立预览、监听源码并串行构建；成功后将 `dist/agent-ui-web-component/agent-ui.js` 自动更新到已绑定消费者的 `public/agent-ui.js`。也可显式执行 Build and update host。发布检查源输入、旧产物 hash 和当前绑定，不覆盖消费者手动修改；构建失败时保留上次成功产物。

## Web Component

桥接工厂、配置、事件与注册入口保存在 producer 的 `integrations/web-component-bridge/`，由本地源码构建 `agent-ui.js`。消费者只载入编译 JavaScript，不安装 producer 的 React 构建依赖。

保留已有 React composition、Plugin、Services 和 Shadow Root。Portal 留在拥有它的主题容器内，不创建第二个 Agent Runtime。消费者使用已绑定 producer 的本地构建产物。

theme、locale、地址和事件沿用当前公开合同。省略主题时使用默认且允许内部切换；Host 受控 theme 时通过 theme-change/onThemeChange 接受 UI 请求。尺寸由实际 Host 容器和产品 Shell 决定，不强制改为另一种产品形态。

## 验证

验证准确文件变更、资源身份、producer 构建、发布前后 hash、实际组件挂载、主题/语言、会话与草稿、卸载清理和生产依赖隔离。静态检查、实际 Host 浏览器、业务连接与 Windows 实机分别报告。

公开接入示例见 [React](../../website/docs/development/react.md)、[Vue](../../website/docs/development/vue.md) 和 [Web Component](../../website/docs/development/web-component.md)。Creator 进程与配置见 [TypeScript 发行](../../packages/creator/docs/typescript-distribution.md)。
