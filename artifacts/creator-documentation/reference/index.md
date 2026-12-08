# API 参考

本栏目按 **一个组件 / 一组 Hook 一页** 的方式整理所有公开 API，每个页面都包含准确 TypeScript 签名、最小可复制示例与高频实战用法。

## 导入路径速查

写代码不确定该从哪个包导入时，直接按场景查下表：

| 导入路径                                  | 适用位置             | 核心导出                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./agent-ui`（项目生成目录）                  | 业务页面             | [`<Agent />`](/reference/agent.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@za38.03/agent-ui-runtime`           | 业务页面 / 插件        | [`<AgentUIProvider />`](/reference/agent-ui-provider.md)、[`useAgent`](/reference/use-agent.md)、[`useOptionalAgent`](/reference/use-agent.md)、[`useAgents`](/reference/use-agents.md)、[`useAgentIdentity`](/reference/use-agents.md)、[`useAgentEvent`](/reference/use-agent-events.md)、[`useAgentAppEvent`](/reference/use-agent-events.md)、[`useHostUser`](/reference/use-agent-events.md)、[`useAgentRuntime`](/reference/use-agent-runtime.md)                                                     |
| `@za38.03/agent-ui-plugins`           | 插件内部             | [`useConversation`](/reference/use-conversation.md)、[`useConversationEvent`](/reference/use-conversation.md#订阅前端运行时事件)、[`useComposer`](/reference/use-composer.md)、[`useResponse`](/reference/use-response.md)、[`usePluginActions`](/reference/use-plugin-actions.md)、[`usePluginInstance`](/reference/use-plugin-actions.md)、[`usePluginService`](/reference/use-plugin-service.md)、[`usePluginEvents`](/reference/use-plugin-events.md)、[`useLocale` / `useLocaleCode`](/reference/use-locale.md) |
| `@za38.03/agent-ui-plugins/contracts` | 自定义插件定义          | `UIPluginDefinition`、`UIPluginComponentProps`、`UIPluginObservableService`、`parseUIPluginManifest`                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@za38.03/agent-ui-plugins/<插件ID>`    | 插件薄入口（按需打包）      | 单个官方插件实现，如 `@za38.03/agent-ui-plugins/composer`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@za38.03/agent-ui-web-component`     | Vue / 原生 HTML 页面 | [`<agent-ui>`](/reference/web-component.md)、`AgentUIConfig`、`AgentUIElement`、`AgentUIEventDetails`                                                                                                                                                                                                                                                                                                                                                                                                  |

## 组件

| 组件                                                       | 用途                                              |
| -------------------------------------------------------- | ----------------------------------------------- |
| [`<Agent />`](/reference/agent.md)                       | React 工程挂载 AI 助理的主组件，负责连接地址、鉴权、主题、语言、业务服务与工具配置。 |
| [`<AgentUIProvider />`](/reference/agent-ui-provider.md) | 包住业务页面组件与 `<Agent />`，让业务按钮与助理共享同一会话或管理多个独立助手。  |
| [`<agent-ui>`](/reference/web-component.md)              | 面向 Vue、微前端与原生 HTML 的 Web Component 嵌入标签。        |

## 业务页面 Hooks

在 `<AgentUIProvider>` 内部的**业务页面组件**中使用：

| Hook                                                                                   | 解决什么问题                                               |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [`useAgent` / `useOptionalAgent`](/reference/use-agent.md)                             | 发送消息、停止生成、新建/切换会话、提交审批，或通过 selector 订阅就绪与运行状态。       |
| [`useAgents` / `useAgentIdentity`](/reference/use-agents.md)                           | 多助手页面按 `agentId` 定位目标 Host、跨助手打开历史会话，或读取当前助手标识。      |
| [`useAgentEvent` / `useAgentAppEvent` / `useHostUser`](/reference/use-agent-events.md) | 监听 `ready` / `run-end` 等生命周期事件、后端下发的业务事件，以及当前展示用户资料。 |

## 插件 Hooks

在 `src/agent-ui/plugins/` 下的**插件组件**中使用：

| Hook                                                                         | 解决什么问题                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------- |
| [`useConversation` / `useConversationEvent`](/reference/use-conversation.md) | 读取会话、消息、内容块与列表项状态（支持安全可选读取），执行单条消息操作，以及订阅前端运行时事件。   |
| [`useComposer`](/reference/use-composer.md)                                  | 读写输入框草稿、附件、引用、结构化 `pluginData`，并触发发送或取消。            |
| [`useResponse`](/reference/use-response.md)                                  | 在回复操作栏（`response-footer`）中读取整次回答合并文本、分支信息与重新生成能力。   |
| [`useAgentRuntime`](/reference/use-agent-runtime.md)                         | 读取 AG-UI 共享 `state`、当前运行状态、执行记录与待处理审批 `interrupts`。 |
| [`usePluginActions` / `usePluginInstance`](/reference/use-plugin-actions.md) | 在任意插件中发消息、停止运行、提交审批，或读取当前插件实例 ID 与挂载信息。             |
| [`usePluginService`](/reference/use-plugin-service.md)                       | 读取并订阅跨插件共享的命名服务（含内置服务与自定义可观察服务）。                    |
| [`usePluginEvents`](/reference/use-plugin-events.md)                         | 在插件内部订阅经过 Schema 校验的后端业务事件。                         |
| [`useLocale` / `useLocaleCode`](/reference/use-locale.md)                    | 读取官方内置双语文案命名空间与当前语言代码（`'zh-CN' \| 'en-US'`）。        |

## 插件契约与速查字典

| 文档                                                            | 用途                                                                                     |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`UIPluginDefinition` 与插槽契约](/reference/plugin-definition.md) | 自定义插件定义字段、`setup` 生命周期、`renderSlot` / `renderScopedSlot`、`dataMessageUIs` 与 `toolkit`。 |
| [官方插槽与能力地图](/reference/slot-map.md)                           | 查询所有官方容器插件开放的 `slots` 名称与能力要求。                                                         |
| [文案字段参考](/reference/locale-reference.md)                      | 查询全部可覆盖的官方多语言键与默认翻译。                                                                   |

- 需要查阅前后端 SSE 请求/响应报文与审批中断协议，见 [AG-UI 协议中心](/protocol/index.md)。
