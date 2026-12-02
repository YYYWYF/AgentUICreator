# `useAgents` / `useAgentIdentity`

`useAgents` 用于在多助手页面中通过 `agentId` 获取指定助手的 `AgentUIHost`、跨助手创建或恢复历史会话，并订阅所有已挂载助手的运行状态。`useAgentIdentity` 读取当前组件所属的 `{ agentId }`。

## 导入与签名

```ts
import {
  useAgents,
  useOptionalAgents,
  useAgentIdentity,
  type AgentUIAgents,
  type AgentUIAgentsSnapshot,
  type AgentUIAgentIdentity,
  type AgentUIThreadRef,
} from '@za38.03/agent-ui-runtime';

function useAgents(): AgentUIAgents;
function useAgents<T>(selector: (snapshot: AgentUIAgentsSnapshot) => T): T;
function useOptionalAgents(): AgentUIAgents | null;
function useAgentIdentity(): AgentUIAgentIdentity | undefined;
```

## 最小示例

```tsx
import { useAgents } from '@za38.03/agent-ui-runtime';

export function DispatchButton() {
  const agents = useAgents();
  const ready = useAgents(s =>
    s.agents.some(a => a.agentId === 'compliance' && a.connection.status === 'ready'),
  );

  return (
    <button
      type="button"
      disabled={!ready}
      onClick={() => void agents.agent('compliance').sendMessage('核查当前话术合规性')}
    >
      提交合规核查
    </button>
  );
}
```

## 返回值与方法

### `AgentUIAgents`

| 方法                      | 参数                      | 返回值                         | 说明                                                                                     |
| ----------------------- | ----------------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| `agent(agentId)`        | `string`                | `AgentUIHost`               | 获取指定已挂载助手的操作句柄；未挂载时抛 `AGENT_UI_AGENT_NOT_FOUND`。                                       |
| `createThread(agentId)` | `string`                | `Promise<AgentUIThreadRef>` | 在指定助手中显式新建会话，返回 `{ agentId, threadId }`。                                               |
| `openThread(target)`    | `{ agentId, threadId }` | `Promise<void>`             | 在指定助手中打开已有历史会话，不创建新会话也不自动修改 `hidden`。                                                  |
| `getSnapshot()`         | 无                       | `AgentUIAgentsSnapshot`     | 读取 `{ agents: readonly AgentUIAgentSnapshot[] }`，每项含 `agentId`、`connection`、`threads`。 |
| `subscribe(listener)`   | `() => void`            | `() => void`                | 订阅任意已挂载助手的连接或 Thread 变化。                                                               |

### `useAgentIdentity()`

在 `<AgentUIAgentProvider agentId="...">` 内部返回 `{ agentId: string }`，在单助手模式或 Provider 外返回 `undefined`。

## 高频实战用法

### 1. 统一历史列表点击后切到对应助手并打开会话

```tsx
import { useAgents, type AgentUIThreadRef } from '@za38.03/agent-ui-runtime';

export function HistoryItem({
  target,
  title,
  onSelectAgent,
}: {
  target: AgentUIThreadRef;
  title: string;
  onSelectAgent: (agentId: string) => void;
}) {
  const agents = useAgents();

  async function open() {
    onSelectAgent(target.agentId);
    await agents.openThread(target);
  }

  return <button type="button" onClick={() => void open()}>{title}</button>;
}
```

### 2. 在共享插件中按 `agentId` 区分不同助手的行为

```tsx
import { useAgentIdentity } from '@za38.03/agent-ui-runtime';

export function AssistantBadge() {
  const identity = useAgentIdentity();
  const label = identity?.agentId === 'compliance' ? '合规核查助手' : '小招客服助手';
  return <span>{label}</span>;
}
```

## 相关链接

- [多 Agent 与工作流入口](/development/multiple-agents.md)
- [`<AgentUIProvider />`](/reference/agent-ui-provider.md) · [`useAgent`](/reference/use-agent.md)
