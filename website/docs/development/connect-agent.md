---
title: "连接 AG-UI 服务"
description: 配置 endpoint、Token/Cookie 鉴权、beforeRequest、自定义 fetch 与多工作流路由。
---

# 连接 AG-UI 服务

为 `<Agent />` 配置 `endpoint` 与鉴权请求头即可连接业务对话服务。完整协议说明见 [AG-UI 协议中心](/protocol/)。

## 1. 配置服务地址

```tsx
import { Agent } from './agent-ui';

export function AssistantPage() {
  return <Agent endpoint="/api/agent" locale="zh-CN" />;
}
```

- 接口必须返回 AG-UI SSE 事件流（`text/event-stream`），不能直接接模型服务的 Chat Completions JSON。
- Vue / 原生 HTML 通过 [`<agent-ui>`](/reference/web-component) 的 `endpoint` 属性配置。

## 2. 请求头与鉴权 {#请求头与鉴权}

通过 `request` 传入用户 Token、租户头与 Cookie 策略（模型 API Key 由业务网关保管）：

```tsx
<Agent
  endpoint="/api/agent"
  request={{
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Tenant-Id': tenantId,
    },
    credentials: 'include',
  }}
/>
```

- `request` 只作用于 AG-UI 对话接口；历史、附件、评价接口在各自服务中携带鉴权（见[服务鉴权配置](./service-integration#服务鉴权配置)）。
- `user` prop 只用于展示头像和昵称，不会注入请求头。

## 3. 请求体与响应流 {#请求体与响应流}

发送消息时，前端默认 `POST` 一份 `RunAgentInput` JSON：

```json ag-ui
{
  "threadId": "thread-123",
  "runId": "run-456",
  "messages": [{ "id": "user-1", "role": "user", "content": "查询订单 O-1042" }],
  "state": {},
  "tools": [],
  "context": [],
  "forwardedProps": {}
}
```

后端返回 `Content-Type: text/event-stream`，每条事件以 `data: {JSON}` 加空行分隔：

```text
data: {"type":"RUN_STARTED","threadId":"thread-123","runId":"run-456"}

data: {"type":"TEXT_MESSAGE_START","messageId":"answer-1","role":"assistant"}

data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"answer-1","delta":"订单正在配送。"}

data: {"type":"TEXT_MESSAGE_END","messageId":"answer-1"}

data: {"type":"RUN_FINISHED","threadId":"thread-123","runId":"run-456","outcome":{"type":"success"}}
```

- `messages` 默认只传本次用户消息，后端按 `threadId` 维护上下文。
- 业务参数通过 `<Agent ctx={...} />` 写入 `forwardedProps.ctx`（见[传递业务参数](./business-context#业务参数-ctx)）。

## 4. 发送前准备请求（`beforeRequest`） {#发送前准备请求}

需要在首次发送前异步向后端申请 `threadId`，或动态改写请求字段时，传 `beforeRequest`：

```tsx
import type { AgentUIBeforeRequest } from '@za38.03/agent-ui-runtime';
import { Agent } from './agent-ui';

const beforeRequest: AgentUIBeforeRequest = async (input, { signal }) => {
  if (input.threadId) return {};

  const res = await fetch('/api/conversations', { method: 'POST', signal });
  if (!res.ok) throw new Error('CREATE_CONVERSATION_FAILED');
  const { threadId } = (await res.json()) as { threadId: string };
  return { threadId };
};

export function AssistantPage() {
  return <Agent endpoint="/api/agent" beforeRequest={beforeRequest} />;
}
```

- 每次发消息、重试、工具续传与审批恢复都会执行；返回字段覆盖原值，`forwardedProps` 与 `forwardedProps.ctx` 按键浅合并。
- 首次返回业务 `threadId` 后会自动绑定当前会话；打开已有历史会话时不要覆盖已有 `threadId`。

## 5. 自定义请求函数（`fetch`） {#自定义请求函数}

网关有外层 JSON 包装、需要动态加签或把自有流转为标准 AG-UI SSE 时，传入自定义 `fetch`：

```ts
// src/agent-ui/services/agent-transport.ts
import type { ConversationRuntimeProviderProps } from '@za38.03/agent-ui-runtime';

export const agentFetch: NonNullable<ConversationRuntimeProviderProps['fetch']> = async (url, init = {}) => {
  const input = JSON.parse(String(init.body ?? '{}'));
  return globalThis.fetch(url, {
    ...init,
    body: JSON.stringify({ input }),
  });
};
```

```tsx
<Agent endpoint="/api/agent" fetch={agentFetch} />
```

必须返回原生流式 `Promise<Response>`（不能返回 Axios 普通 data 对象），并保留 `init.signal` 以支持停止生成。

## 6. 同一会话调用不同工作流

在 `plugins/composer/index.tsx` 放置 `<ConversationComposerSend endpoint="/api/workflows/..." />`，或调用 `agent.sendMessage(text, { endpoint: '/api/workflows/...' })`：
- 沿用当前 `threadId`（只有显式新建会话才产生新 `threadId`），重试和审批自动回到原工作流地址。
- 需要多个完全隔离的助手见[多助手与工作流](./multiple-agents#同一助手的工作流入口)。

## 7. 开发态临时连接测试

开发时可在 Creator「设置 → 连接 Agent」填写临时测试地址（支持浏览器直连或由 Creator 转发避开跨域）。生产构建会完全忽略此设置；验证真实鉴权前先关闭临时连接。

![Creator 的「连接 Agent」设置：填写服务地址，选择连接方式并使用此地址。](/images/development/agent-connection.png)
