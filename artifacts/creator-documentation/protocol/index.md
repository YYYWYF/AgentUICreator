# AG-UI 协议总览

Agent UI 前端通过 **HTTP POST + SSE（`Content-Type: text/event-stream`）** 与后端 Agent 通信。本协议中心面向后端与全栈研发，直接给出可对照抓包和联调的请求/响应报文。

:::tip 联调前先确认一条前提
**模型服务的 OpenAI Chat Completions JSON 不能直接作为 `<Agent endpoint="..." />` 的后端接口。** 业务网关或 Agent 服务需输出下方标准的 AG-UI SSE 事件流；如需兼容自有网关协议，前端可通过 [`<Agent fetch={...} />`](/development/connect-agent.md#自定义请求函数) 转换。
:::

## 1. 前端请求体：`RunAgentInput`

用户发送一条普通文字消息时，前端向 `endpoint` 发起 `POST` 请求（`Content-Type: application/json`）：

```json ag-ui
{
  "threadId": "thread-123",
  "runId": "run-456",
  "messages": [
    {
      "id": "user-1",
      "role": "user",
      "content": "查询客户工单 T-1042 的最新处理进度"
    }
  ],
  "state": {},
  "tools": [],
  "context": [],
  "forwardedProps": {
    "ctx": {
      "scene": "customer-desk"
    }
  }
}
```

| 字段               | 后端如何处理                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `threadId`       | 当前会话唯一 ID。同一会话后续消息、工具续传、审批恢复沿用同一 ID，后端按它维护上下文；首次发送前如需后端签发，前端通过 [`beforeRequest`](/development/connect-agent.md#发送前准备请求) 注入。 |
| `runId`          | 本次运行 ID，响应中的 `RUN_STARTED` / `RUN_FINISHED` 必须回传相同值。                                                                        |
| `messages`       | **普通发送默认只携带本次用户消息**，前端工具续传只带本次工具结果。后端应按 `threadId` 管理历史上下文，不要假设每次请求都传全量历史。                                                  |
| `state`          | 前端当前持有的 AG-UI 共享状态快照。                                                                                                       |
| `tools`          | 前端显式开放给 Agent 的前端工具 / `human` 交互工具声明。                                                                                       |
| `context`        | 由前端 `getRunContext` 生成的 `{ description, value }[]` 页面摘要条目。                                                                  |
| `forwardedProps` | 扩展载荷。业务页面通过 `<Agent ctx={...} />` 或 `sendMessage(text, { ctx })` 传入的参数位于 `forwardedProps.ctx`。                              |
| `resume`         | 仅在审批或中断恢复请求中出现，见[审批与中断恢复](/protocol/approval-and-interrupt.md)。                                                             |

## 2. 服务端最简 SSE 响应流

响应头必须为 `Content-Type: text/event-stream; charset=utf-8`，每条事件写成一行 `data: {JSON}` 后跟一个空行：

```text
data: {"type":"RUN_STARTED","threadId":"thread-123","runId":"run-456"}

data: {"type":"TEXT_MESSAGE_START","messageId":"answer-1","role":"assistant"}

data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"answer-1","delta":"工单 T-1042 当前由信用卡中心处理中，"}

data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"answer-1","delta":"预计今日 18:00 前反馈。"}

data: {"type":"TEXT_MESSAGE_END","messageId":"answer-1"}

data: {"type":"RUN_FINISHED","threadId":"thread-123","runId":"run-456","outcome":{"type":"success"}}

```

### 结束与错误事件约定

| 运行结果          | 发送事件                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| 正常结束          | `{"type":"RUN_FINISHED","threadId":"...","runId":"...","outcome":{"type":"success"}}`                      |
| 暂停等待审批 / 人工输入 | `{"type":"RUN_FINISHED","threadId":"...","runId":"...","outcome":{"type":"interrupt","interrupts":[...]}}` |
| 运行失败          | `{"type":"RUN_ERROR","message":"查询服务超时","code":"UPSTREAM_TIMEOUT"}`（或返回非 2xx HTTP 状态）                      |

***

## 核心事件家族速查

| 类别        | 关键事件                                                                             | 关联 ID                       | 详细规范                                            |
| --------- | -------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------- |
| 运行生命周期    | `RUN_STARTED` / `RUN_FINISHED` / `RUN_ERROR`                                     | `threadId`、`runId`          | 本页上方                                            |
| 文本回复      | `TEXT_MESSAGE_START` / `CONTENT` / `END`                                         | `messageId`                 | 本页上方                                            |
| 深度思考      | `REASONING_START` / `REASONING_MESSAGE_*` / `REASONING_END`                      | `messageId`                 | [思考内容展示](/plugins/reasoning.md#显示条件与数据来源)       |
| 工具调用与流式输出 | `TOOL_CALL_START` / `ARGS` / `END` / `RESULT` + `CUSTOM TOOL_CALL_STREAM_RESULT` | `toolCallId`                | [工具调用与流式输出](/protocol/tools-and-streaming.md)   |
| 审批与中断恢复   | `RUN_FINISHED(outcome.type="interrupt")` / 旧版 `CUSTOM ON_INTERRUPT`              | `toolCallId`、`interrupt.id` | [审批与中断恢复](/protocol/approval-and-interrupt.md)  |
| 共享状态      | `STATE_SNAPSHOT` / `STATE_DELTA`（RFC 6902 JSON Patch）                            | —                           | [多模态与业务卡片事件](/protocol/multimodal-and-cards.md) |
| 活动卡片      | `ACTIVITY_SNAPSHOT` / `ACTIVITY_DELTA`                                           | `messageId`、`activityType`  | [多模态与业务卡片事件](/protocol/multimodal-and-cards.md) |
| 自定义业务事件   | `CUSTOM`（`name` + `value`）                                                       | `name`                      | [多模态与业务卡片事件](/protocol/multimodal-and-cards.md) |

:::warning 同名 `delta` 字段类型并不相同

- `TEXT_MESSAGE_CONTENT.delta`：纯文本字符串增量。
- `TOOL_CALL_ARGS.delta`：**JSON 字符串片段**，拼接完再反序列化为参数对象。
- `STATE_DELTA.delta`：JSON Patch 操作数组（如 `[{"op":"replace","path":"/jobs/j1/stageProgress","value":0.5}]`）。
  :::

## 下一步

- 联调工具调用与实时进度日志 → [工具调用与流式输出](/protocol/tools-and-streaming.md)
- 联调高危操作审批与用户确认 → [审批与中断恢复](/protocol/approval-and-interrupt.md)
- 联调图片/音视频/PDF、图表、计划与自定义卡片 → [多模态与业务卡片事件](/protocol/multimodal-and-cards.md)
- 前端配置鉴权、`beforeRequest` 与自定义 `fetch` → [连接 AG-UI 服务](/development/connect-agent.md)
