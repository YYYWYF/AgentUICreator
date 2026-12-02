# `useAgent` / `useOptionalAgent`

`useAgent` 让 `<AgentUIProvider>` 内的业务组件读写当前助理的就绪状态、运行状态，并调用发消息、停止生成、新建/切换会话与审批恢复等操作。`useOptionalAgent` 在外层没有 Provider 时返回 `null` 而不抛错。

## 导入与签名

```ts
import {
  useAgent,
  useOptionalAgent,
  type AgentUIHost,
  type AgentUIHostSnapshot,
} from '@za38.03/agent-ui-runtime';

// 无参数：返回稳定操作句柄，不自动订阅状态更新
function useAgent<TState = unknown>(): AgentUIHost<TState>;

// 传 selector：精确订阅返回值（Object.is 比较）
function useAgent<T, TState = unknown>(
  selector: (snapshot: AgentUIHostSnapshot<TState>) => T,
): T;

function useOptionalAgent<TState = unknown>(): AgentUIHost<TState> | null;
```

## 最小示例

```tsx
import { useAgent } from '@za38.03/agent-ui-runtime';

export function QuickAskButton() {
  const agent = useAgent();
  const ready = useAgent(s => s.status === 'ready');
  const running = useAgent(s => s.runtime?.run.status === 'running');

  return (
    <button
      type="button"
      disabled={!ready || running}
      onClick={() => void agent.sendMessage('帮我汇总今日高优工单')}
    >
      {running ? '生成中…' : '汇总工单'}
    </button>
  );
}
```

## 返回值：`AgentUIHost` 核心方法

| 方法 / 字段                                              | 类型 / 参数                                             | 说明                                                                           |
| ---------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------- |
| `sendMessage(input, options?)`                       | `string \| AgentUserInput`，可选 `{ endpoint?, ctx? }` | 发送文本或媒体 URL，可按次覆盖工作流地址和 `ctx`。需 `status === 'ready'`。                        |
| `sendComposer(options?)`                             | 可选 `{ endpoint?, ctx? }`                            | 提交当前输入框草稿、附件和引用。                                                             |
| `abortRun()`                                         | 无参数，返回 `void`                                       | 停止当前流式生成，保留会话与面板。                                                            |
| `startNewConversation()`                             | 返回 `Promise<void>`                                  | 创建并切换到新会话。                                                                   |
| `createThread()`                                     | 返回 `Promise<string>`                                | 显式新建并切换会话，返回新 `threadId`（原挂载 Thread 可继续在后台运行）。                               |
| `openThread(threadId)`                               | `string` → `Promise<void>`                          | 按历史会话服务打开已有会话。                                                               |
| `resumeInterrupts(responses)`                        | `AgentInterruptResponse[]` → `Promise<void>`        | 提交审批决定或补充信息以恢复暂停的运行。                                                         |
| `getSnapshot()`                                      | 返回 `AgentUIHostSnapshot<TState>`                    | 读取 `{ status: 'initializing' \| 'ready' \| 'blocked' \| 'error', runtime }`。 |
| `getThreads()` / `thread(id)`                        | 返回已挂载 Thread 快照 / 句柄                                | 观察或操作当前已挂载的后台 Thread（不是全量后端历史列表）。                                            |
| `on(event, listener)` / `onAppEvent(name, listener)` | 返回取消订阅函数                                            | 命令式订阅生命周期事件或业务事件。                                                            |

## 高频实战用法

### 1. 发送带业务 `ctx` 和文档 URL 的消息 \{#发送已有附件-url}

```tsx
const agent = useAgent();

async function analyzeAttachment(fileUrl: string, orderId: string) {
  if (agent.getSnapshot().status !== 'ready') return;
  await agent.sendMessage(
    {
      content: [
        { type: 'text', text: '请核对这份对账单异常项' },
        {
          type: 'document',
          name: '对账单.pdf',
          source: { type: 'url', value: fileUrl, mimeType: 'application/pdf' },
        },
      ],
    },
    { ctx: { orderId, scene: 'reconciliation' } },
  );
}
```

- 仅支持 HTTP(S) URL 来源（`source.type: 'data'` 内联 Base64 会抛出 `UnsupportedAgentInputError`）；`audio` / `video` 必填精确 MIME，`image` / `document` 可选。
- 该方法直接引用文件 URL，不会清空当前输入框草稿；Agent 服务需自行具备访问该 URL（如签名链接）的权限。

### 2. 兼容独立渲染的组件（`useOptionalAgent`）

如果一个业务组件既可能嵌在 `<AgentUIProvider>` 内，也可能独立渲染在无助手页面，使用 `useOptionalAgent()` 避免抛出 `AGENT_UI_PROVIDER_MISSING`：

```tsx
import { useOptionalAgent } from '@za38.03/agent-ui-runtime';

export function TicketHeader({ ticketId }: { ticketId: string }) {
  const agent = useOptionalAgent();
  return (
    <header>
      <h2>工单 #{ticketId}</h2>
      {agent && (
        <button type="button" onClick={() => void agent.sendMessage(`查看工单 ${ticketId}`)}>
          问小招
        </button>
      )}
    </header>
  );
}
```

## 错误码（`AgentUIHostError`） \{#错误处理}

| 错误码                          | 触发原因与处理                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| `AGENT_UI_NOT_READY`         | `status !== 'ready'` 时调用了操作方法；调用前判断就绪并捕获异常。                                                   |
| `AGENT_UI_SESSION_ENDED`     | 发送或审批恢复过程中组件被卸载或连接重建。                                                                         |
| `AGENT_UI_PROVIDER_MISSING`  | 组件未放在 `<AgentUIProvider>` 内（可选场景请改用 `useOptionalAgent`）。                                      |
| `AGENT_UI_MULTIPLE_SURFACES` | 同一 Host 内挂载了多个 `<Agent />`；多助手请用 [`<AgentUIAgentProvider>`](/reference/agent-ui-provider.md)。 |
| `AGENT_UI_THREAD_NOT_FOUND`  | `host.thread(id)` 的目标 Thread 未挂载；打开历史请用 `openThread(id)`。                                     |

## 相关链接

- [用业务页面控制 Agent](/development/react-host-control.md) · [多 Agent 与工作流入口](/development/multiple-agents.md)
- [`<AgentUIProvider />`](/reference/agent-ui-provider.md) · [`useAgents`](/reference/use-agents.md) · [`useAgentEvent`](/reference/use-agent-events.md)
