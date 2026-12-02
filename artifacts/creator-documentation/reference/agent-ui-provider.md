# `<AgentUIProvider />`

`<AgentUIProvider />` 在业务页面外层建立共享宿主上下文，让同级的业务组件能够通过 [`useAgent`](/reference/use-agent.md)、[`useAgents`](/reference/use-agents.md) 和 [`useAgentEvent`](/reference/use-agent-events.md) 观察并控制助理。

## 导入与签名

```tsx
import { AgentUIProvider, AgentUIAgentProvider, type AgentUIUser } from '@za38.03/agent-ui-runtime';

declare function AgentUIProvider(props: {
  user?: AgentUIUser | null | undefined;
  children: ReactNode;
}): ReactElement;

declare function AgentUIAgentProvider(props: {
  agentId: string;
  children: ReactNode;
}): ReactElement;
```

## 最小示例

```tsx
import { AgentUIProvider, useAgent } from '@za38.03/agent-ui-runtime';
import { Agent } from './agent-ui';

export function TicketPage() {
  return (
    <AgentUIProvider user={{ userId: 'u-1001', userName: '张工' }}>
      <AnalyzeButton />
      <Agent endpoint="/api/agent" />
    </AgentUIProvider>
  );
}

function AnalyzeButton() {
  const agent = useAgent();
  const ready = useAgent(s => s.status === 'ready');
  return (
    <button type="button" disabled={!ready} onClick={() => void agent.sendMessage('分析当前工单')}>
      AI 分析工单
    </button>
  );
}
```

## Props 说明

### `AgentUIProvider`

| 属性         | 类型                    | 必填 | 说明                                                                              |
| ---------- | --------------------- | -- | ------------------------------------------------------------------------------- |
| `children` | `ReactNode`           | 是  | 包含业务组件和 `<Agent />`；单助手模式内放一个 `<Agent />`，多助手模式按独立 `agentId` 组合。                |
| `user`     | `AgentUIUser \| null` | 否  | 共享展示资料（`userId`、`userName`、`avatar`）；仅用于展示，不生成鉴权头，可被 `<Agent user={...} />` 覆盖。 |

### `AgentUIAgentProvider`

| 属性         | 类型          | 必填 | 说明                                                                                    |
| ---------- | ----------- | -- | ------------------------------------------------------------------------------------- |
| `agentId`  | `string`    | 是  | 同一 `AgentUIProvider` 下唯一的助手标识（非空、无首尾空白、不超过 100 字符），供 `useAgents().agent(agentId)` 定位。 |
| `children` | `ReactNode` | 是  | 该助手对应的独立 `<Agent />` 与专属业务组件。                                                         |

## 高频实战用法

### 1. 单助手页面：业务按钮与助理并列

把 `<AgentUIProvider>` 放在业务页面顶层，业务按钮和 `<Agent />` 互不嵌套；`<Agent />` 可以安全地放在侧栏或抽屉容器中，用 `hidden` 控制显隐。

### 2. 多助手页面：同页隔离多个独立助手

当招行客户服务工作台需要同时挂载“小招问答”和“合规核查”两个独立助手时，使用外层 `AgentUIProvider` + 各自的 `AgentUIAgentProvider`（保留挂载并用 `hidden` 切换可见性）：

```tsx
import { useState } from 'react';
import { AgentUIProvider, AgentUIAgentProvider } from '@za38.03/agent-ui-runtime';
import { Agent } from './agent-ui';

export function MultiAssistantWorkbench() {
  const [active, setActive] = useState<'xiaozhao' | 'compliance'>('xiaozhao');

  return (
    <AgentUIProvider>
      <div>
        <button type="button" onClick={() => setActive('xiaozhao')}>小招助手</button>
        <button type="button" onClick={() => setActive('compliance')}>合规核查</button>
      </div>
      <div hidden={active !== 'xiaozhao'}>
        <AgentUIAgentProvider agentId="xiaozhao">
          <Agent endpoint="/api/agent/xiaozhao" />
        </AgentUIAgentProvider>
      </div>
      <div hidden={active !== 'compliance'}>
        <AgentUIAgentProvider agentId="compliance">
          <Agent endpoint="/api/agent/compliance" />
        </AgentUIAgentProvider>
      </div>
    </AgentUIProvider>
  );
}
```

## 相关链接

- [用业务页面控制 Agent](/development/react-host-control.md) · [多 Agent 与工作流入口](/development/multiple-agents.md)
- [`<Agent />`](/reference/agent.md) · [`useAgent`](/reference/use-agent.md) · [`useAgents`](/reference/use-agents.md)
