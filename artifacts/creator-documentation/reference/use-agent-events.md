# `useAgentEvent` / `useAgentAppEvent` / `useHostUser`

这组 Hooks 用于在 `<AgentUIProvider>` 内的业务组件中**被动响应事件与读取用户信息**：

- `useAgentEvent`：监听就绪、会话切换、运行开始与结束。
- `useAgentAppEvent`：订阅后端通过 AG-UI `CUSTOM` 事件下发的业务事件。
- `useHostUser`：读取外层 Provider 传入的展示用户资料。

## 导入与签名

```ts
import {
  useAgentEvent,
  useAgentAppEvent,
  useHostUser,
  type AgentUIEventMap,
  type AgentUIAppEventListener,
  type AgentUIUser,
} from '@za38.03/agent-ui-runtime';

function useAgentEvent<K extends keyof AgentUIEventMap>(
  event: K,
  listener: (payload: AgentUIEventMap[K]) => void,
): void;

function useAgentAppEvent<TPayload = unknown>(
  name: string,
  listener: AgentUIAppEventListener<TPayload>,
): void;

function useHostUser(): AgentUIUser | null | undefined;
```

## 最小示例

```tsx
import { useAgentEvent, useAgentAppEvent } from '@za38.03/agent-ui-runtime';

export function WorkbenchEventBridge({ onSelectTicket }: { onSelectTicket: (id: string) => void }) {
  useAgentEvent('run-end', ({ threadId, run }) => {
    console.log('运行结束', threadId, run.status);
  });

  useAgentAppEvent('app.ticket.selected', event => {
    const data = event.payload;
    if (data && typeof data === 'object' && 'ticketId' in data && typeof data.ticketId === 'string') {
      onSelectTicket(data.ticketId);
    }
  });

  return null;
}
```

## 事件与参数表

### `useAgentEvent` 事件类型（`AgentUIEventMap`）

| 事件名               | `payload` 结构                                                    | 触发含义                                      |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------- |
| `'ready'`         | `{ threadId: string }`                                          | 前端会话就绪（重连后可能再次触发）。                        |
| `'status-change'` | `{ status: 'initializing' \| 'ready' \| 'blocked' \| 'error' }` | 前端会话连接状态变化。                               |
| `'thread-change'` | `{ threadId: string }`                                          | 当前会话 ID 改变（如首次绑定业务 ID 或切换历史会话）。           |
| `'run-start'`     | `{ threadId: string; run: AgentRunState }`                      | Agent 开始一次运行。                             |
| `'run-end'`       | `{ threadId: string; run: AgentRunState }`                      | 本次运行结束（包含完成、等待审批、取消或出错，需检查 `run.status`）。 |

### `useAgentAppEvent` 回调参数

回调接收 `AgentApplicationEvent<TPayload>`，包含 `{ name, payload, producer }`。只接收当前会话的**实时事件**，不重放历史；组件卸载或切换会话时自动清理订阅。需先在 `<Agent appEventSchemas={...} />` 注册对应事件 Schema。

## 高频实战用法

### 1. 会话绑定业务 ID 后同步更新浏览器 URL

```tsx
import { useAgentEvent } from '@za38.03/agent-ui-runtime';

export function ThreadUrlSync() {
  useAgentEvent('thread-change', ({ threadId }) => {
    const url = new URL(window.location.href);
    url.searchParams.set('threadId', threadId);
    window.history.replaceState(null, '', url);
  });
  return null;
}
```

### 2. 读取当前展示用户信息（`useHostUser`）

```tsx
import { useHostUser } from '@za38.03/agent-ui-runtime';

export function OperatorGreeting() {
  const user = useHostUser();
  return <span>当前坐席：{user?.userName ?? '未登录'}</span>;
}
```

## 相关链接

- [用业务页面控制 Agent](/development/react-host-control.md) · [`useAgent`](/reference/use-agent.md)
- [`usePluginEvents`](/reference/use-plugin-events.md)（插件内部订阅业务事件）
