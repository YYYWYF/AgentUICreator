# 工具调用与流式输出

后端 Agent 调用工具时，通过标准 `TOOL_CALL_*` 事件把调用过程推送给前端；长耗时工具如需边执行边输出日志或中间文本，发送 `CUSTOM TOOL_CALL_STREAM_RESULT` 即可原地刷新对应工具卡片。

下面示例均以每行一条 JSON（对应浏览器 DevTools EventStream 的 Data 列）展示；实际 HTTP 响应中每条前加 `data: ` 并以空行分隔。

## 1. 标准工具调用生命周期（`TOOL_CALL_*`）

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-1"}
{"type":"TOOL_CALL_START","toolCallId":"call-1","toolCallName":"lookup_order"}
{"type":"TOOL_CALL_ARGS","toolCallId":"call-1","delta":"{\"orderId\":\"O-1042\"}"}
{"type":"TOOL_CALL_END","toolCallId":"call-1"}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"call-1","role":"tool","content":"{\"status\":\"shipped\",\"eta\":\"18:00\"}"}
{"type":"TEXT_MESSAGE_START","messageId":"answer-1","role":"assistant"}
{"type":"TEXT_MESSAGE_CONTENT","messageId":"answer-1","delta":"订单 O-1042 已发货，预计 18:00 送达。"}
{"type":"TEXT_MESSAGE_END","messageId":"answer-1"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-1","outcome":{"type":"success"}}
```

### 关键规则

| 事件                 | 必填字段                               | 说明                                                                            |
| ------------------ | ---------------------------------- | ----------------------------------------------------------------------------- |
| `TOOL_CALL_START`  | `toolCallId`、`toolCallName`        | 声明工具调用开始；若存在同名具名卡片（`toolkit[toolCallName]`），前端优先走专属卡片，否则由默认 `tool-result` 渲染。 |
| `TOOL_CALL_ARGS`   | `toolCallId`、`delta`               | 参数 JSON 字符串增量，可拆成多条发送，前端按序拼接。                                                 |
| `TOOL_CALL_END`    | `toolCallId`                       | 仅表示**参数传输结束**，工具本身仍在执行（卡片仍保持运行态）。                                             |
| `TOOL_CALL_RESULT` | `messageId`、`toolCallId`、`content` | 携带最终结果（`role: "tool"`）。业务 JSON 对象需先 `JSON.stringify` 为字符串填入 `content`。        |

:::note 不要跳过 `TOOL_CALL_START` 直接发结果
仅发送 `TOOL_CALL_RESULT` 而没有前置 `TOOL_CALL_START`，前端无法可靠建立工具名称、入参与卡片路由。
:::

## 2. 工具结果流式输出（`CUSTOM TOOL_CALL_STREAM_RESULT`）

当后端工具执行耗时较长（如批量核查、脚本检查、多步日志输出），在 `TOOL_CALL_END` 之后、`TOOL_CALL_RESULT` 之前，按顺序发送多条 `CUSTOM` 事件：

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-2"}
{"type":"TOOL_CALL_START","toolCallId":"call_1","toolCallName":"check_workspace"}
{"type":"TOOL_CALL_ARGS","toolCallId":"call_1","delta":"{\"scope\":\"prod\"}"}
{"type":"TOOL_CALL_END","toolCallId":"call_1"}
{"type":"CUSTOM","name":"TOOL_CALL_STREAM_RESULT","value":{"toolCallId":"call_1","messageId":"result_1","content":"[1/2] 正在拉取配置快照...\n"}}
{"type":"CUSTOM","name":"TOOL_CALL_STREAM_RESULT","value":{"toolCallId":"call_1","messageId":"result_1","content":"[2/2] 校验通过，无异常项。\n"}}
{"type":"TOOL_CALL_RESULT","toolCallId":"call_1","messageId":"result_1","role":"tool","content":"[1/2] 正在拉取配置快照...\n[2/2] 校验通过，无异常项。\n"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-2","outcome":{"type":"success"}}
```

### 流式输出字段与前端行为

| 规则              | 说明                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------- |
| **增量而非全量**      | `value.content` 是**本次新增片段**，前端会自动按 `toolCallId` 累加，多个并发工具交错输出不会串台。                                 |
| **无需额外注册**      | 该扩展事件由 `@za38.03/agent-ui-runtime` 自动消费，无需在前端新建插件或配置 `appEventSchemas`。                            |
| **前端卡片状态**      | 收到中间片段时，工具 renderer 的 `result` 为累计文本且 **`isPreliminary === true`**；卡片不会触发“成功完成自动收起”。               |
| **最终替换**        | 收到标准 `TOOL_CALL_RESULT` 后，其完整 `content` 会**替换**中间累计文本，且 `isPreliminary` 恢复为 `false`；此后的迟到流式片段会被忽略。 |
| **SubAgent 归属** | 如果流式输出属于子 Agent 内的工具调用，在事件顶层附带与该工具调用一致的 `subagentRunId`。                                           |
| **取消与持久化**      | 用户中止或运行出错时，前端保留已收到的中间片段；刷新页面后的最终展示以历史会话接口返回为准。                                                     |

## 3. 前端工具与 `human` 交互工具的续传约定

当后端调用前端在 `RunAgentInput.tools` 中声明的前端工具（`frontend`）或交互提问工具（如 `ask_user_question`）：

1. 后端发送 `TOOL_CALL_START` → `TOOL_CALL_ARGS` → `TOOL_CALL_END`，**不发送 `TOOL_CALL_RESULT`**，直接发送 `RUN_FINISHED`（`outcome: { type: "success" }`）把控制权交回前端。
2. 前端执行本地方法或等待用户提交表单后，在同一 `threadId` 上自动发起下一次 POST 请求，在 `messages` 中携带对应 `toolCallId` 的工具结果消息（`role: "tool"`），由后端继续推理。

## 相关链接

- [工具调用卡片（tool-result）](/plugins/tool-result.md) · [自定义工具卡片与前端工具](/development/frontend-tools.md)
- [审批与中断恢复](/protocol/approval-and-interrupt.md) · [多模态与业务卡片事件](/protocol/multimodal-and-cards.md)
