# 多模态与业务卡片事件

除了纯文本回复与普通 JSON 工具卡片，Agent UI 还支持**多模态工具结果**、**内置官方数据卡片**以及**完全自定义的 `CUSTOM` 业务消息卡片**。

## 1. 多模态工具结果（图片、音频、视频、PDF 文档）

后端在 `TOOL_CALL_RESULT.content` 中返回**片段数组的 JSON 字符串**，默认的 `tool-result` 插件会自动按顺序渲染图片预览、音视频播放器与文件下载卡片：

```jsonl
{"type":"TOOL_CALL_START","toolCallId":"media-1","toolCallName":"render_report"}
{"type":"TOOL_CALL_ARGS","toolCallId":"media-1","delta":"{\"quarter\":\"Q4\"}"}
{"type":"TOOL_CALL_END","toolCallId":"media-1"}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"media-1","role":"tool","content":"[{\"type\":\"text\",\"text\":\"季度分析报告已生成：\"},{\"type\":\"image\",\"source\":{\"type\":\"url\",\"value\":\"https://example.test/report.png\",\"mimeType\":\"image/png\"},\"metadata\":{\"filename\":\"report.png\"}},{\"type\":\"document\",\"source\":{\"type\":\"url\",\"value\":\"https://example.test/report.pdf\",\"mimeType\":\"application/pdf\"},\"metadata\":{\"filename\":\"Q4分析报告.pdf\"}}]"}
```

### 支持的片段类型与 `source` 来源

- 文本片段：`{ "type": "text", "text": "..." }`
- 媒体片段：`type` 为 `"image"`、`"audio"`、`"video"` 或 `"document"`，通过 `source` 指定资源来源：

| `source.type` | 字段要求                                       | 前端渲染方式                                                                    |
| ------------- | ------------------------------------------ | ------------------------------------------------------------------------- |
| `"url"`       | `value` 为 HTTP(S) 或 Blob URL，`mimeType` 可选 | 直接预览或下载；业务需保证浏览器有访问权限（如签名 URL）。                                           |
| `"data"`      | `value` 为 Base64 内容，**必须提供 `mimeType`**    | 前端直接内联解码渲染。                                                               |
| `"file"`      | `value` 为业务文件 ID，可附 `provider`             | 通过前端 `tool-result` 的 `resolveFile(source, { signal })` 解析为实际地址，不会自动猜 URL。 |

***

## 2. 官方卡片触发事件对照表

启用对应插件后，后端发送下表约定的事件即可直接点亮对应卡片：

| 官方插件                        | 触发协议与匹配键                                                                 | 插件详细文档                                                     |
| --------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `reasoning`                 | `REASONING_START` / `REASONING_MESSAGE_*` / `REASONING_END`              | [思考内容展示](/plugins/reasoning.md#显示条件与数据来源)                  |
| `chart-message`             | `CUSTOM`，`name: "chart"`                                                 | [图表展示](/plugins/chart-message.md#显示条件与数据来源)                |
| `agent-plan-message`        | `ACTIVITY_SNAPSHOT` / `ACTIVITY_DELTA`，`activityType: "agent-plan"`      | [任务计划与完成状态](/plugins/agent-plan-message.md#显示条件与数据来源)      |
| `agent-status-message`      | `TOOL_CALL_*`，`toolCallName: "mock_agent_status"`                        | [Agent 工作状态](/plugins/agent-status-message.md#显示条件与数据来源)   |
| `job-progress-message`      | `TOOL_CALL_*`（`run_ci_job`） + `STATE_SNAPSHOT/DELTA`（`jobs[toolCallId]`） | [后台任务进度](/plugins/job-progress-message.md#显示条件与数据来源)       |
| `generated-file-message`    | `TOOL_CALL_RESULT`，`toolCallName: "generate_file"`                       | [生成文件](/plugins/generated-file-message.md#显示条件与数据来源)       |
| `source-citations-message`  | `TOOL_CALL_RESULT`，`toolCallName: "search_sources"`                      | [引用来源](/plugins/source-citations-message.md#显示条件与数据来源)     |
| `retrieval-chunks`          | `TOOL_CALL_RESULT`，`toolCallName: "search_docs"`                         | [文档检索片段](/plugins/retrieval-chunks.md#显示条件与数据来源)           |
| `web-search`                | `TOOL_CALL_RESULT`，`toolCallName: "web_search"`                          | [网页搜索结果](/plugins/web-search.md#显示条件与数据来源)                 |
| `context-retrieval-message` | `CUSTOM`，`name: "CONTEXT_CONTENT"`                                       | [上下文检索结果](/plugins/context-retrieval-message.md#显示条件与数据来源) |
| `task-group`                | 父工具调用 + `SUBAGENT_*` + 带 `subagentRunId` 的子消息                            | [SubAgent 任务与结果](/plugins/task-group.md#显示条件与数据来源)         |

### 典型卡片事件示例

**图表卡片（`CUSTOM name="chart"`）：**

```jsonl
{"type":"CUSTOM","name":"chart","value":{"title":"季度客户满意度","items":[{"label":"第一季度","value":92},{"label":"第二季度","value":96}]}}
```

**任务计划卡片（`ACTIVITY_SNAPSHOT` + `ACTIVITY_DELTA`）：**

```jsonl
{"type":"ACTIVITY_SNAPSHOT","messageId":"plan-1","activityType":"agent-plan","replace":true,"content":{"title":"生成月度经营报告","steps":[{"id":"search","label":"检索经营指标"},{"id":"write","label":"汇总报告正文"}],"activeIndex":0}}
{"type":"ACTIVITY_DELTA","messageId":"plan-1","activityType":"agent-plan","patch":[{"op":"replace","path":"/activeIndex","value":1}]}
{"type":"ACTIVITY_DELTA","messageId":"plan-1","activityType":"agent-plan","patch":[{"op":"replace","path":"/activeIndex","value":2}]}
```

**后台任务进度卡片（`STATE_SNAPSHOT/DELTA` + `run_ci_job`）：**

```jsonl
{"type":"STATE_SNAPSHOT","snapshot":{"jobs":{"job-1":{"stageIndex":0,"stageProgress":0.1,"eta":"约 1 分钟"}}}}
{"type":"TOOL_CALL_START","toolCallId":"job-1","toolCallName":"run_ci_job"}
{"type":"TOOL_CALL_ARGS","toolCallId":"job-1","delta":"{\"target\":\"生成对账报告\",\"stages\":[{\"name\":\"拉取流水\",\"weight\":1},{\"name\":\"生成文件\",\"weight\":2}]}"}
{"type":"TOOL_CALL_END","toolCallId":"job-1"}
{"type":"STATE_DELTA","delta":[{"op":"replace","path":"/jobs/job-1/stageIndex","value":1},{"op":"replace","path":"/jobs/job-1/stageProgress","value":0.5},{"op":"replace","path":"/jobs/job-1/eta","value":"即将完成"}]}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"job-1","role":"tool","content":"{\"status\":\"success\",\"summary\":\"报告已生成\",\"elapsedMs\":2300}"}
```

***

## 3. 自定义 `CUSTOM` 业务事件：两种消费方式

后端在现有 SSE 流中发送自定义 `CUSTOM` 事件（建议使用业务命名空间前缀，如 `app.ticket.summary`）：

```jsonl
{"type":"CUSTOM","name":"app.ticket.summary","value":{"ticket_id":"T-1042","title":"无法登录工作台"}}
```

前端按业务场景二选一消费：

| 消费目标                | 前端接入方式                                                                                                                                                                 | 是否进入对话消息流 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| **在对话中渲染成专属业务卡片**   | 用 `defineDataMessageUI({ name: 'app.ticket.summary', render })` 注册（无需配置 `appEventSchemas`），见[自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events.md)。                  | 是         |
| **触发业务页面联动 / 通知弹窗** | 在 `<Agent appEventSchemas={...} />` 注册 Schema，再由业务页面 [`useAgentAppEvent`](/reference/use-agent-events.md) 或插件 [`usePluginEvents`](/reference/use-plugin-events.md) 监听。 | 否（仅实时通知）  |

## 相关链接

- [插件数据接入总表](/plugins/ag-ui-data.md) · [自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events.md)
- [工具调用与流式输出](/protocol/tools-and-streaming.md) · [审批与中断恢复](/protocol/approval-and-interrupt.md)
