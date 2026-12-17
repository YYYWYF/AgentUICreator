# 开发文档

本节面向需要直接编写代码接入业务接口、定制样式、替换官方组件或开发自定义插件的前端开发者。工程可完全通过代码维护，也可随时配合 [Creator](/guide/index.md) 使用；生产构建与线上运行不依赖 Creator。

> 以下相对路径均默认位于 `src/agent-ui/`（若初始化时指定了其他目录，替换为对应前缀即可）。

## 核心修改入口

| 修改目标                       | 文件路径                                                 |
| -------------------------- | ---------------------------------------------------- |
| 布局结构、区域尺寸、插件顺序与启停          | `src/agent-ui/app-ui.json`                           |
| 组件 Props、局部样式、业务扩展或替换官方 UI | `src/agent-ui/plugins/<插件ID>/index.tsx`              |
| 悬浮入口、面板容器尺寸与展开收起交互         | `src/agent-ui/application/shell/`                    |
| 主题变量与全局样式覆盖                | `src/agent-ui/styles.css`                            |
| 官方中英文文案覆盖                  | `src/agent-ui/application/locales.ts`                |
| 历史会话数据接口                   | `src/agent-ui/services/conversations/data-source.ts` |

对话地址、鉴权请求头、附件上传与回复评价等服务配置直接通过 `<Agent />` Props 传入。

***

## 开发指南索引

### 1. 应用接入

| 场景                             | 文档                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 了解生成目录与核心文件职责                  | [工程结构与修改入口](/development/project-structure.md)                                                               |
| 将助手挂载到 React / Vue / HTML 页面   | [React 接入](/development/react.md) · [Vue 接入](/development/vue.md) · [HTML 嵌入](/development/web-component.md) |
| 连接 AG-UI 对话接口、配置鉴权与自定义 `fetch` | [连接 AG-UI 服务](/development/connect-agent.md)                                                                 |
| 配置主题、语言、欢迎语、用户信息与初始会话          | [Agent 参数与配置](/development/agent-options.md)                                                                 |

### 2. 界面与插件定制

| 场景                        | 文档                                                    |
| ------------------------- | ----------------------------------------------------- |
| 调整区域尺寸、插件排列、启停与窄屏抽屉       | [布局与插件组合](/development/layout-and-composition.md)     |
| 切换内置主题、修改品牌色与 CSS Token   | [主题与样式](/development/theme-and-styling.md)            |
| 覆盖欢迎语、推荐问题与中英文文案          | [语言与文案](/development/localization.md)                 |
| 定制悬浮入口、面板外框与收起动画          | [自定义 Shell](/development/shell-customization.md)      |
| 为官方插件配置 Props、局部样式或扩展业务按钮 | [定制官方插件](/development/component-customization.md)     |
| 启用未默认开启的官方插件，或替换为自有组件     | [启用与替换插件](/development/enable-and-replace-plugins.md) |
| 开发并注册自定义业务插件              | [新建自定义插件](/development/create-plugin.md)              |
| 接管官方插件实现源码与后续同步           | [源码接管与升级](/development/source-takeover.md)            |

### 3. 业务服务接入

| 场景                    | 文档                                                                             |
| --------------------- | ------------------------------------------------------------------------------ |
| 查看全部业务服务的接入入口与能力边界    | [业务服务接入总览](/development/service-integration.md)                                |
| 对接历史会话列表与聊天记录接口       | [历史会话](/development/history-backend.md)                                        |
| 在同一会话中展示不同专家的名称与头像    | [多专家发言者](/development/message-speaker.md)                                      |
| 对接文件/图片上传与历史回显        | [附件上传](/development/attachment-upload.md)                                      |
| 保存用户对回复的赞/踩评价         | [回复评价](/development/feedback-service.md)                                       |
| 对接 `@` 提及搜索与 `/` 快捷命令 | [@ 提及与 / 命令](/development/composer-sources.md)                                 |
| 语音转写与一号通登录（开发中）       | [语音转写](/development/speech-to-text.md) · [一号通登录](/development/auth-service.md) |

### 4. 业务联动与扩展

| 场景                          | 文档                                              |
| --------------------------- | ----------------------------------------------- |
| 通过业务页面按钮控制助手展开、发送、停止与新建会话   | [业务页面联动](/development/react-host-control.md)    |
| 同页组合多个独立助手，或在单助手内切换工作流      | [多助手与工作流](/development/multiple-agents.md)      |
| 向 Agent 传递业务参数（`ctx`）与页面上下文 | [传递业务参数（ctx）](/development/business-context.md) |
| 让 Agent 在回复中组合卡片、表单和按钮      | [用 A2UI 展示交互卡片](/development/a2ui.md)           |
| 定制后端工具卡片，或注册交互表单与前端方法       | [工具卡片与前端工具](/development/frontend-tools.md)     |
| 跨插件共享状态、读取结果卡片数据与展示临时提示     | [跨插件通信与取数](/development/plugin-interaction.md)  |
| 将自定义 AG-UI 事件渲染为消息卡片        | [自定义事件与卡片](/development/custom-ag-ui-events.md) |
| 按实际使用的插件优化构建体积              | [按需打包](/development/plugin-bundling.md)         |

***

## 常用 API 与导入路径 \{#常用-api}

- **业务页面控制**（从 `@za38.03/agent-ui-runtime` 导入，需在 [`<AgentUIProvider>`](/reference/agent-ui-provider.md) 内调用）：
  - [`useAgent`](/reference/use-agent.md) / [`useAgents`](/reference/use-agents.md)：发送消息、停止运行、新建/切换会话与读取连接状态
  - [`useAgentEvent`](/reference/use-agent-events.md) / [`useAgentAppEvent`](/reference/use-agent-events.md)：订阅运行事件与业务事件
  - [`useAgentRuntime`](/reference/use-agent-runtime.md)：读取共享 `state` 与待处理审批中断
- **插件内部开发**（从 `@za38.03/agent-ui-plugins` 导入）：
  - [`useConversation`](/reference/use-conversation.md)（消息与发言者）、[`useComposer`](/reference/use-composer.md)（草稿与发送）、[`useResponse`](/reference/use-response.md)（整轮回复文本）
  - [`usePluginActions`](/reference/use-plugin-actions.md)（会话操作）、[`usePluginService`](/reference/use-plugin-service.md)（共享服务）、[`usePluginEvents`](/reference/use-plugin-events.md)（事件）、[`useLocale`](/reference/use-locale.md)（语言文案）
- **应用组件入口**：
  - 单助手场景：从 `./agent-ui` 导入 [`<Agent />`](/reference/agent.md)
  - 同页多助手场景：从 `@za38.03/agent-ui-runtime/ui` 导入 `<AgentUIApplication />`（见[多助手与工作流](/development/multiple-agents.md)）

### 后端传参方式对照

| 传参需求                      | 配置方式                                                 | 后端接收位置                                                                     |
| ------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| Token、租户头、Cookie          | `<Agent request={{ headers, credentials }} />`       | HTTP Headers / Cookie（[详情](/development/connect-agent.md#请求头与鉴权)）          |
| 业务 JSON 参数（如 `orderId`）   | `<Agent ctx={...} />` 或 `sendMessage(text, { ctx })` | `RunAgentInput.forwardedProps.ctx`（[详情](/development/business-context.md)） |
| 发送前同步读取页面上下文              | `<Agent getRunContext={() => [...]} />`              | `RunAgentInput.context`（[详情](/development/agent-options.md#传入业务上下文)）       |
| 发送前异步申请 `threadId` 或改写请求体 | `<Agent beforeRequest={async (input) => ...} />`     | 合并至 `RunAgentInput`（[详情](/development/connect-agent.md#发送前准备请求)）           |
| 汇总 `@` 提及、`/` 命令等输入框插件数据  | `plugins/composer/index.tsx` 的 `requestAdapter`      | 按约定写入 `RunAgentInput`（[详情](/plugins/composer.md#请求适配)）                     |

如需改写 HTTP 外层封装或转换非标准流协议，使用 `<Agent fetch={customFetch} />`（见[自定义请求函数](/development/connect-agent.md#自定义请求函数)）。

### 其他常用导入与参考文档

| 导入路径                                  | 主要导出                                                                  |
| ------------------------------------- | --------------------------------------------------------------------- |
| `@za38.03/agent-ui-runtime/ui`        | `AgentUIApplication`、`AgentUIShellProps`、`AgentUICompatibilityRoot`   |
| `@za38.03/agent-ui-plugins/contracts` | `UIPluginDefinition`、`UIPluginComponentProps`、`parseUIPluginManifest` |
| `@za38.03/agent-ui-plugins/<插件ID>`    | 单个官方插件实现（[按需打包](/development/plugin-bundling.md)）                     |

- 相关参考：[API 参考](/reference/index.md) · [插件库](/plugins/index.md) · [官方插槽地图](/reference/slot-map.md) · [文案字段参考](/reference/locale-reference.md) · [AG-UI 协议](/protocol/index.md) · [`<agent-ui>` Web Component](/reference/web-component.md)
