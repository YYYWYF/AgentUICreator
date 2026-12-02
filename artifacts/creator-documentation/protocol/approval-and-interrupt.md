# 审批与中断恢复

当 Agent 需要执行敏感操作（如清理缓存、提交工单变更、发起资金相关指令）或补充确认信息时，后端暂停当前运行并等待用户决定。Agent UI 同时支持**新版标准 Interrupt 协议**与**旧版 `CUSTOM ON_INTERRUPT` 命令审批协议**。

| 维度        | 标准 Interrupt（新接入推荐）                             | 旧版 `CUSTOM ON_INTERRUPT`（存量兼容）        |
| --------- | ----------------------------------------------- | ------------------------------------- |
| 后端触发方式    | `RUN_FINISHED` 中设置 `outcome.type = "interrupt"` | 流内发送 `CUSTOM`（`name: "ON_INTERRUPT"`） |
| 关联工具方式    | 通过 `interrupts[].toolCallId` 精确关联               | 通过工具名 + 参数匹配                          |
| 前端恢复请求    | 同一 `threadId` 请求中携带顶层 `resume[]` 数组             | 通过既有 command 续跑通道提交决策                 |
| 是否支持多中断并行 | 支持（`interrupts` 数组可含多项，恢复时需逐一应答）                | 按 `action_requests` 列表匹配              |

***

## 1. 标准 Interrupt 协议（推荐）

### 第 1 步：后端发工具调用并以 `outcome.type = "interrupt"` 暂停

在工具参数传输结束（`TOOL_CALL_END`）后，后端不返回 `TOOL_CALL_RESULT`，直接通过 `RUN_FINISHED` 返回非空的 `interrupts` 数组：

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-1"}
{"type":"TOOL_CALL_START","toolCallId":"call-1","toolCallName":"remove_cache"}
{"type":"TOOL_CALL_ARGS","toolCallId":"call-1","delta":"{\"path\":\".cache\"}"}
{"type":"TOOL_CALL_END","toolCallId":"call-1"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-1","outcome":{"type":"interrupt","interrupts":[{"id":"confirm-1","reason":"tool_call","message":"请确认是否清理 .cache 目录","toolCallId":"call-1","responseSchema":{"type":"object","properties":{"approved":{"type":"boolean"}},"required":["approved"]}}]}}
```

| `interrupts[]` 字段 | 必填      | 说明                                                        |
| ----------------- | ------- | --------------------------------------------------------- |
| `id`              | 是       | 本次中断唯一标识，恢复请求中的 `interruptId` 必须原样回传。                     |
| `reason`          | 是       | 中断原因标识（如 `"tool_call"`、`"approval"`）。                     |
| `toolCallId`      | 关联工具时必填 | 关联前面已发送的 `TOOL_CALL_START.toolCallId`，前端把审批 UI 绑定到对应工具卡片。 |
| `message`         | 否       | 展示给用户的确认说明文案。                                             |
| `responseSchema`  | 否       | 约束 `resume[].payload` 的 JSON Schema。                      |

### 第 2 步：前端通过同一 `threadId` 的 `resume[]` 提交决定

用户在工具卡片点击“允许/拒绝”，或业务代码调用 `host.resumeInterrupts([...])` 后，前端向同一 `endpoint` 发送恢复请求（保持同一 `threadId`，生成新的 `runId`）：

```json ag-ui
{
  "threadId": "thread-1",
  "runId": "run-2",
  "messages": [],
  "state": {},
  "tools": [],
  "context": [],
  "forwardedProps": {},
  "resume": [
    {
      "interruptId": "confirm-1",
      "status": "resolved",
      "payload": {
        "approved": true
      }
    }
  ]
}
```

- `status` 取值为 `"resolved"`（用户已提交决定/数据）或 `"cancelled"`（用户取消操作）。
- 一次暂停存在多个 `interrupts` 时，前端必须一次性提交全部 `interruptId` 的响应；且未处理完所有中断前，普通发消息会被运行时拦截。

### 第 3 步：后端继续执行并返回最终结果

后端校验 `resume[]` 后执行工具并推回 `TOOL_CALL_RESULT` 与最终回答：

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-2"}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"call-1","role":"tool","content":"{\"removed\":true}"}
{"type":"TEXT_MESSAGE_START","messageId":"answer-1","role":"assistant"}
{"type":"TEXT_MESSAGE_CONTENT","messageId":"answer-1","delta":"已清理 .cache 目录。"}
{"type":"TEXT_MESSAGE_END","messageId":"answer-1"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-2","outcome":{"type":"success"}}
```

***

## 2. 旧版 `CUSTOM ON_INTERRUPT`（存量服务兼容）

如果存量后端（如既有 LangGraph / DeepAgents 适配服务）使用 `CUSTOM ON_INTERRUPT` 下发审批请求，在工具参数结束后发送：

```jsonl
{"type":"TOOL_CALL_START","toolCallId":"call-1","toolCallName":"remove_cache"}
{"type":"TOOL_CALL_ARGS","toolCallId":"call-1","delta":"{\"path\":\".cache\"}"}
{"type":"TOOL_CALL_END","toolCallId":"call-1"}
{"type":"CUSTOM","name":"ON_INTERRUPT","value":{"action_requests":[{"name":"remove_cache","args":{"path":".cache"},"description":"请确认是否清理缓存"}],"review_configs":[{"action_name":"remove_cache","allowed_decisions":["approve","reject"]}]}}
```

- `action_requests`：待审批操作列表（含 `name`、`args`、`description`）。
- `review_configs`：每个工具允许的决策类型（`allowed_decisions`，如 `["approve", "reject"]`）。
- 前端会自动匹配当前工具调用并在 `tool-result` 卡片中渲染允许/拒绝按钮，用户点击后通过原有 command 通道续跑，绝不会在前端伪造工具结果。

***

## 3. 与 `ask_user_question` 交互提问的区别

- **审批中断（本页）**：使用 `outcome.type = "interrupt"` + `resume[]`（或 `CUSTOM ON_INTERRUPT`），用于高危工具放行与服务端恢复。
- **结构化提问卡片（`ask_user_question`）**：走 `human` 工具路径（`TOOL_CALL_START/ARGS/END` + `RUN_FINISHED(success)`），用户选完选项后前端把答案作为普通 `role: "tool"` 结果消息发回后端。详情见[询问用户（ask-user-question）](/plugins/ask-user-question.md#agent-服务接入)。

## 相关链接

- [工具调用卡片：自定义审批卡片与按钮样式](/plugins/tool-result.md#自己画审批卡片和按钮)
- [`useAgent`](/reference/use-agent.md) · [`useAgentRuntime`](/reference/use-agent-runtime.md)
