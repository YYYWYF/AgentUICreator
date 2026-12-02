# 官方插槽与能力地图

当你想**把自定义插件放进界面指定位置**，或者**用自研组件替换某个官方插件**时，需要知道两件事：

1. 父容器在 `app-ui.json` 里开放了哪个 **`slots.<插槽名>`**；
2. 你的插件在 `manifest.json` 的 `capabilities` 里要填什么 **能力标识** 才能被该插槽接收。

本页汇总了全部 6 个官方容器插件的子插槽、所有后台渲染/服务插件的归属位置，以及对应服务 ID。

:::tip 布局 `slot` 和插件 `slots` 的区别

- **页面大区域排版**（左右分栏、上下分区）：用 `app-ui.json` 布局树里的 `{ "type": "slot", "plugins": [...] }`，对 `capabilities` 无强制限制，任何普通组件插件都能放进去。
- **插件内部特定位置**（输入框按钮、回复页脚、消息区渲染器）：写在父插件对象的 `slots.<插槽名>` 中，必须匹配下表中的 **`接受的 capability`**。
  :::

***

## 1. 会话界面（`conversation-surface`）

对话主容器，负责承载欢迎区、消息区、输入框以及各类消息渲染器。

### 内容插槽（`mode: "content"`，放普通 UI 插件）

| 插槽名 (`slots.<名>`)  | 数量          | 接受的 `capability`                 | 位置与用途       | 官方对应插件                         |
| ------------------ | ----------- | -------------------------------- | ----------- | ------------------------------ |
| `headerActions`    | 多个 (`many`) | `theme-control`、`locale-control` | 对话区右上角操作区   | `theme-switch`、`locale-switch` |
| `emptyWelcome`     | 单个 (`one`)  | 无限制                              | 空会话时的欢迎区内容  | 自定义欢迎组件                        |
| `emptySuggestions` | 多个 (`many`) | `conversation-suggestions`       | 空会话时的开场推荐问题 | `conversation-suggestions`     |
| `composer`         | 单个 (`one`)  | `conversation-composer`          | 底部主消息输入区    | `composer`                     |

### 渲染器插槽（`mode: "renderer"`，按消息/工具作用域渲染）

以下插槽均为单个（`one`），组件内通过 `usePluginRenderScope()` 读取当前作用域数据：

| 插槽名 (`slots.<名>`)         | 接受的 `capability`                                  | 渲染什么内容                | 官方对应插件                         |
| ------------------------- | ------------------------------------------------- | --------------------- | ------------------------------ |
| `thinkingIndicator`       | `conversation-thinking-indicator-renderer`        | 首字输出前的思考中占位提示         | `thinking-indicator`           |
| `reasoningGroup`          | `conversation-reasoning-renderer`                 | 助理思考过程折叠区             | `reasoning`                    |
| `toolGroup`               | `conversation-tool-group-renderer`                | 多个工具调用的折叠分组           | `tool-group`                   |
| `toolTimeline`            | `conversation-tool-timeline-renderer`             | 单条回复的工具执行时间线          | `tool-timeline`                |
| `toolFallback`            | `conversation-tool-fallback-renderer`             | 未注册专用 UI 时的默认工具卡片与审批区 | `tool-result`                  |
| `taskGroup`               | `conversation-task-group-renderer`                | SubAgent 嵌套任务卡片       | `task-group`                   |
| `assistantResponseFooter` | `conversation-assistant-response-footer-renderer` | 整轮助理回复底部的操作栏          | `response-footer`              |
| `userEditComposer`        | `conversation-user-edit-composer-renderer`        | 编辑已发送用户消息的编辑器         | `lexical-edit-composer`        |
| `transientMessages`       | `conversation-transient-messages-renderer`        | 仅前端展示的临时通知消息          | `transient-assistant-messages` |

***

## 2. 消息输入（`composer`）

底部输入框容器，内部划分了 6 个精细插槽：

| 插槽名 (`slots.<名>`) | 数量          | 接受的 `capability`                                                               | 位置与用途                      | 官方对应插件                                             |
| ----------------- | ----------- | ------------------------------------------------------------------------------ | -------------------------- | -------------------------------------------------- |
| `triggers`        | 多个 (`many`) | `conversation-composer-trigger`                                                | 输入触发器与浮层菜单（`@`、`/`、技能）     | `mention-trigger`、`slash-command-trigger`、`skills` |
| `beforeInput`     | 多个 (`many`) | `conversation-composer-before-input`                                           | 附件区与输入框之间的预览条              | `conversation-quote`、`skills-selection`            |
| `input`           | 单个 (`one`)  | `conversation-composer-input`                                                  | 文本输入框本体（不配置时使用默认 textarea） | `lexical-composer-input`                           |
| `leadingActions`  | 多个 (`many`) | `conversation-composer-leading-action`、`conversation-composer-trailing-action` | 输入框左下角/前部操作按钮              | `add-attachment-action`                            |
| `trailingActions` | 多个 (`many`) | `conversation-composer-trailing-action`、`conversation-composer-leading-action` | 发送按钮左侧的操作按钮                | `dictation-action`                                 |
| `submitAction`    | 单个 (`one`)  | `conversation-composer-submit-action`                                          | 发送与停止主按钮                   | `submit-action`                                    |

***

## 3. 回复操作栏（`response-footer`）

位于每轮完整助理回复下方：

| 插槽名 (`slots.<名>`) | 数量          | 接受的 `capability`                         | 位置与用途        | 官方对应插件                                                                    |
| ----------------- | ----------- | ---------------------------------------- | ------------ | ------------------------------------------------------------------------- |
| `actions`         | 多个 (`many`) | `conversation-assistant-response-action` | 回复下方的行内操作按钮组 | `copy-action`、`reload-action`、`export-markdown-action`、`feedback-actions` |

***

## 4. 会话列表与工作台侧栏容器

### 会话列表（`conversation-thread-list`）

| 插槽名 (`slots.<名>`) | 数量          | 接受的 `capability`      | 位置与用途           | 官方对应插件            |
| ----------------- | ----------- | --------------------- | --------------- | ----------------- |
| `headerActions`   | 多个 (`many`) | `conversation-create` | 搜索框和历史列表上方的操作入口 | `navigation-menu` |

### 功能菜单（`navigation-menu`）

没有子插槽。工作台将 `agent-identity`、`navigation-menu`、`conversation-thread-list` 放在同一个 Column 的三个同级 Slot 中，由外层布局控制侧栏折叠。

### 多内容侧栏（`workbench-panel`，工作台模板）

| 插槽名 (`slots.<名>`) | 数量            | 接受的 `capability`       | 位置与用途              | 官方对应插件                    |
| ----------------- | ------------- | ---------------------- | ------------------ | ------------------------- |
| `main`            | 单个 (`one`，必填) | `conversation-surface` | 左侧常驻的主对话区域         | `conversation-surface`    |
| `mainActions`     | 多个 (`many`)   | 无限制                    | 对话区上方工具栏（常放侧栏打开按钮） | `workbench-panel-actions` |

***

## 5. `applicationPlugins` 中的无界面插件与服务 ID

以下两类官方插件不需要放入布局 `root`，而是配置在 `app-ui.json` 顶层的 **`applicationPlugins`** 中：

### 具名消息与工具卡片注册插件

| 插件 ID                       | 注册类型         | 匹配的 AG-UI 工具名 / 数据消息名                                    |
| --------------------------- | ------------ | -------------------------------------------------------- |
| `chart-message`             | Data Message | `chart`（`CUSTOM.name`）                                   |
| `context-retrieval-message` | Data Message | `CONTEXT_CONTENT`（`CUSTOM.name`）                         |
| `agent-plan-message`        | Data Message | `agui-activity/agent-plan`（`activityType: "agent-plan"`） |
| `ask-user-question`         | Tool UI      | `ask_user_question`                                      |
| `agent-status-message`      | Tool UI      | `mock_agent_status`                                      |
| `job-progress-message`      | Tool UI      | `run_ci_job`                                             |
| `generated-file-message`    | Tool UI      | `generate_file`                                          |
| `source-citations-message`  | Tool UI      | `search_sources`                                         |
| `retrieval-chunks`          | Tool UI      | `search_docs`                                            |
| `web-search`                | Tool UI      | `web_search`                                             |

### 内置服务提供插件与服务名（供 `inject` / `usePluginService` 使用）

| 插件 ID                         | 提供的服务 ID (`provides`)                              | 用途                 |
| ----------------------------- | -------------------------------------------------- | ------------------ |
| `conversation-data-source`    | `agent-ui.conversation-data-source`                | 历史会话接口数据源          |
| `conversation-service`        | `agent-ui.conversations`、`agent-ui.thread-binding` | 会话列表状态、缓存与切换管理     |
| `theme-provider`              | `agent-ui.theme`                                   | 主题状态与切换            |
| `locale-provider`             | `agent-ui.locale`                                  | 语言与文案状态            |
| `conversation-command-source` | `conversation.slash-command-source`                | `/` 快捷命令列表与执行动作    |
| `workbench-panel`             | `agent-ui.workbench-panel`                         | 打开、切换、关闭工作台右侧多内容面板 |
| `skills`（开发中）                 | `conversation.skills`                              | 当前已选技能状态           |
| `auth-gate`（开发中）              | `auth.gate`、`auth.session`                         | 登录拦截与会话资料          |

需要自己往某个插槽放插件或替换官方插件时，直接按[手动启用与替换官方插件](/development/enable-and-replace-plugins.md)或[创建自定义插件](/development/create-plugin.md)操作即可。
