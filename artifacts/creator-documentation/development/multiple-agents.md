# 多 Agent 与工作流入口

单助手页面直接用 `./agent-ui` 导出的 `<Agent />`；需要在同一页面组合多个独立助手、按 `agentId` 切换或控制后台任务时，使用 `<AgentUIProvider>` + `<AgentUIApplication>`。

## 1. 同一个助手切换多个工作流 \{#同一助手的工作流入口}

不需要注册多个助手。在 `src/agent-ui/plugins/composer/index.tsx` 中放多个带不同 `endpoint` 的发送按钮即可，它们共享同一个会话（`threadId`）：

```tsx
import { ConversationComposerSend } from '@za38.03/agent-ui-plugins';

<>
  <ConversationComposerSend endpoint="/api/workflows/query-order" size="default">
    查订单
  </ConversationComposerSend>
  <ConversationComposerSend endpoint="/api/workflows/refund" size="default">
    办退款
  </ConversationComposerSend>
  <ConversationComposerSend>发送</ConversationComposerSend>
</>
```

- 也可以在代码里调用 `agent.sendMessage(text, { endpoint: '/api/workflows/refund' })` 按次指定工作流 URL。
- 只有显式新建会话才生成新的 `threadId`；切工作流不会清空上下文，重试与审批会自动回到原工作流地址。

## 2. 同页组合多个独立助手 \{#多助手与受控显示}

从 `@za38.03/agent-ui-runtime/ui` 导入 `AgentUIApplication`，并用 `hidden` 控制显示（不要用条件渲染卸载，否则隐藏期间的后台生成会中断）：

```tsx
import { useState } from 'react';
import { AgentUIProvider } from '@za38.03/agent-ui-runtime';
import { AgentUIApplication } from '@za38.03/agent-ui-runtime/ui';
import { agentUIProject } from './agent-ui/application/project-config';

export function Assistants() {
  const [active, setActive] = useState('research');

  return (
    <AgentUIProvider>
      <button onClick={() => setActive('research')}>研究助手</button>
      <button onClick={() => setActive('writer')}>写作助手</button>

      <AgentUIApplication
        agentId="research"
        endpoint="/api/research/run"
        project={agentUIProject}
        hidden={active !== 'research'}
      />
      <AgentUIApplication
        agentId="writer"
        endpoint="/api/writer/run"
        project={agentUIProject}
        hidden={active !== 'writer'}
      />
    </AgentUIProvider>
  );
}
```

- 省略 `hidden` 可同时并排展示多个助手；不同助手可共享同一份 `agentUIProject`，也可各自传入不同的 `Shell` 或布局配置。
- 如果多个助手共用 UI 但需要隔离自定义业务 Service，分别传入工厂函数 `createServices={() => ({ 'tickets.selection': createTicketSelectionService() })}`。
- **Vue / HTML 多助手**：通过 `element.config = { agents: [{ agentId: 'research', endpoint: '...', hidden: false }, ...] }` 配置（见 [`<agent-ui>` API](/reference/web-component.md)）。

## 3. 从业务页面控制指定助手

在 `<AgentUIProvider>` 内部使用 `useAgents()` 按 `agentId` 定位目标助手（单助手的 `useAgent()` 不会自动跟随当前可见助手）：

```tsx
import { useAgents } from '@za38.03/agent-ui-runtime';

export function AssistantControls({ agentId }: { agentId: string }) {
  const agents = useAgents();
  const ready = useAgents(s =>
    s.agents.find(a => a.agentId === agentId)?.connection.status === 'ready',
  );

  return (
    <>
      <button disabled={!ready} onClick={() => void agents.agent(agentId).sendMessage('帮我汇总今日数据')}>
        发送任务
      </button>
      <button disabled={!ready} onClick={() => void agents.createThread(agentId)}>
        新建会话
      </button>
    </>
  );
}
```

常用方法：`agents.agent(agentId)`（获取助手实例句柄）、`agents.createThread(agentId)`（新建会话）、`agents.openThread({ agentId, threadId })`（打开已有历史会话）。

## 4. 观察和控制后台 Thread \{#观察和控制后台-thread}

一个助手新建或切到其他会话后，之前正在生成的 Thread 仍可在后台继续运行。读取某个助手所有已挂载 Thread：

```tsx
import { useAgents } from '@za38.03/agent-ui-runtime';

export function useMountedThreads(agentId: string) {
  return useAgents(s => s.agents.find(a => a.agentId === agentId)?.threads);
}
```

针对单个后台 Thread 的操作：

| 操作                                                | 说明                              |
| ------------------------------------------------- | ------------------------------- |
| `host.getThreads()` / `host.subscribeThreads(fn)` | 读取或监听已挂载的 Thread（含后台运行；非全量历史列表） |
| `host.thread(threadId)`                           | 获取指定已挂载 Thread 句柄（不会切换界面）       |
| `thread.abortRun()`                               | 仅停止该 Thread，不影响当前展示会话           |
| `thread.resumeInterrupts(responses)`              | 向该后台 Thread 提交审批结果              |
| `thread.sendMessage(input, options?)`             | 向该 Thread 发送消息                  |

## 5. 同一后端 Agent 复用 PC 与移动端界面

保持 `agentId` 与 `endpoint` 一致，按设备替换 `project.Shell`（或同时替换 `appUIModelSource`）：

```tsx
const pcProject = { ...agentUIProject, Shell: PcShell };
const mobileProject = { ...agentUIProject, Shell: MobileShell };

<AgentUIProvider>
  <AgentUIApplication
    agentId="assistant"
    endpoint="/api/agent"
    project={isMobile ? mobileProject : pcProject}
  />
</AgentUIProvider>
```

***

## 错误码与生命周期参考

### 常见错误码

| 错误码                         | 含义                                   |
| --------------------------- | ------------------------------------ |
| `AGENT_UI_AGENT_NOT_FOUND`  | 目标助手未挂载或已卸载                          |
| `AGENT_UI_THREAD_NOT_FOUND` | 目标 Thread 当前未挂载（历史会话需先 `openThread`） |
| `AGENT_UI_NOT_READY`        | 连接尚未就绪                               |
| `AGENT_UI_SESSION_ENDED`    | 卸载或重建期间操作被中止                         |

### 生命周期速查

- 改 `hidden` 或收起 Shell：保持挂载，后台生成继续。
- 条件渲染卸载、更改 `agentId`/`endpoint` 或刷新页面：结束当前运行生命周期。
