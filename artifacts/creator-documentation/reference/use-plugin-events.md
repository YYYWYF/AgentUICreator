# `usePluginEvents`

`usePluginEvents` 让插件组件订阅后端通过 AG-UI `CUSTOM` 事件下发的实时业务通知（需先在 `<Agent appEventSchemas={...} />` 注册事件 Schema）。

## 导入与签名

```ts
import { usePluginEvents, type UIPluginEvents } from '@za38.03/agent-ui-plugins';
import type { AgentApplicationEvent } from '@za38.03/agent-ui-plugins/contracts';

function usePluginEvents(): UIPluginEvents;

interface UIPluginEvents {
  subscribe<TPayload = unknown>(
    name: string,
    listener: (event: AgentApplicationEvent<TPayload>) => void | Promise<void>,
  ): () => void;
}
```

## 最小示例

```tsx
import { useEffect, useState } from 'react';
import { usePluginEvents } from '@za38.03/agent-ui-plugins';

export function TicketAlertBanner() {
  const events = usePluginEvents();
  const [ticketId, setTicketId] = useState<string | null>(null);

  useEffect(() => {
    return events.subscribe<{ ticketId: string }>('app.ticket.escalated', event => {
      setTicketId(event.payload.ticketId);
    });
  }, [events]);

  if (!ticketId) return null;
  return <div role="status">工单 {ticketId} 已升级处理</div>;
}
```

## 参数与返回值

| 项          | 类型                                                                  | 说明                                                            |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `name`     | `string`                                                            | 与后端 `CUSTOM.name` 一致的业务事件名（推荐带业务前缀，如 `app.ticket.escalated`）。 |
| `listener` | `(event: AgentApplicationEvent<TPayload>) => void \| Promise<void>` | 收到实时事件时调用；`event` 包含 `{ name, payload, producer }`。           |
| 返回值        | `() => void`                                                        | 取消订阅函数；在 `useEffect` 返回该函数即可在组件卸载时自动清理。                       |

:::note 实时事件 vs 消息卡片
`usePluginEvents` 只接收当前会话的**实时通知**，不会重放历史记录，也不自动在消息流中插入卡片。如果要把 `CUSTOM` 事件持久化并渲染成对话中的消息卡片，请使用 `defineDataMessageUI`，见[自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events.md)。
:::

## 高频实战用法

### 1. 在 `<Agent />` 注册事件校验 Schema

在业务页面给 `<Agent appEventSchemas={...} />` 注册 Zod Schema，保证插件收到的 `payload` 符合契约：

```tsx
import { z } from 'zod';
import { Agent } from './agent-ui';

const appEventSchemas = {
  'app.ticket.escalated': z.object({ ticketId: z.string(), level: z.enum(['P1', 'P2']) }),
};

export function WorkbenchPage() {
  return <Agent endpoint="/api/agent" appEventSchemas={appEventSchemas} />;
}
```

### 2. 在 `definition.ts` 的 `setup` 中订阅事件并写入共享服务

当事件监听不依赖某个 UI 组件是否可见时，在插件 `setup(context)` 中直接调用 `context.events.subscribe(...)` 并返回清理函数：

```ts
setup(context) {
  return context.events.subscribe('app.ticket.escalated', event => {
    console.log('收到工单升级事件：', event.payload);
  });
}
```

## 相关链接

- [自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events.md) · [`UIPluginDefinition` 与 `setup`](/reference/plugin-definition.md#setup-上下文)
- [`useAgentAppEvent`](/reference/use-agent-events.md)（业务页面订阅后端业务事件） · [`useConversationEvent`](/reference/use-conversation.md#订阅前端运行时事件)（插件内部订阅前端运行时事件）
