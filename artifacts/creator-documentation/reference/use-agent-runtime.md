# `useAgentRuntime`

`useAgentRuntime` 用于在插件组件内读取 AG-UI 共享状态（`STATE_SNAPSHOT` / `STATE_DELTA`）、当前会话信息、运行状态、执行列表以及待处理审批 `interrupts`。

## 导入与签名

```ts
import {
  useAgentRuntime,
  type AgentRuntimeController,
  type AgentRuntimeSnapshot,
} from '@za38.03/agent-ui-runtime';

// 无参数：返回控制器，不自动订阅状态更新
function useAgentRuntime<TState = unknown>(): AgentRuntimeController<TState>;

// 传 selector：精确订阅目标字段（Object.is 比较）
function useAgentRuntime<TValue, TState = unknown>(
  selector: (snapshot: AgentRuntimeSnapshot<TState>) => TValue,
): TValue;
```

## 最小示例

```tsx
import { useAgentRuntime } from '@za38.03/agent-ui-runtime';

export function RunStatusBadge() {
  const status = useAgentRuntime(snapshot => snapshot.run.status);
  const interruptCount = useAgentRuntime(snapshot => snapshot.interrupts.length);

  if (interruptCount > 0) return <span>待审批（{interruptCount}）</span>;
  if (status === 'running') return <span>执行中…</span>;
  return <span>空闲</span>;
}
```

## 返回值

插件内部通过 `run.id` 读取本次运行的 `runId`：

```tsx
const runId = useAgentRuntime(snapshot => snapshot.run.id);
```

请求准备完成后，该值与实际发送的 `runId` 一致，包括 `beforeRequest` 返回的自定义 ID。运行结束后保留；下一次请求准备期间或尚未运行的新会话中为 `undefined`。

### `AgentRuntimeSnapshot<TState>`（selector 参数）

| 字段             | 类型                                                                                                                        | 说明                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `conversation` | `{ id: string }`                                                                                                          | 当前会话标识（`conversation.id` 即 `threadId`）。                                      |
| `state`        | `TState`                                                                                                                  | 后端通过 `STATE_SNAPSHOT` / `STATE_DELTA` 同步的 AG-UI 共享状态。                        |
| `run`          | `{ id?: string; status: 'idle' \| 'running' \| 'awaiting-input' \| 'error'; error?: { message: string; code?: string } }` | 本次运行的 ID、状态和错误信息。                                                            |
| `messages`     | `AgentMessage[]`                                                                                                          | 当前运行投影的消息列表（渲染对话列表请优先用 [`useConversation`](/reference/use-conversation.md)）。 |
| `executions`   | `AgentExecution[]`                                                                                                        | 当前轮次活跃的工具、思考、步骤与 SubAgent 执行记录。                                              |
| `interrupts`   | `AgentInterrupt[]`                                                                                                        | 当前会话尚未处理的审批或中断请求数组。                                                          |

### `AgentRuntimeController<TState>`（无参数模式）

包含 `getSnapshot()`、`subscribe(listener)`、`subscribeApplicationEvents(listener)`、`setState(valueOrUpdater)`、`sendMessage(input, options?)`、`resumeInterrupts(responses)`、`startNewConversation()` 与 `abortRun()`。

插件内部也能修改同一份 AG-UI 共享 state：

```tsx
const runtime = useAgentRuntime<{ selectedId?: string }>();
runtime.setState(previous => ({ ...previous, selectedId: 'A1' }));
runtime.setState({}); // 整体替换为空对象
```

传对象时整体替换，传函数时基于最新状态更新。修改会通知订阅者，本身不发请求；下一次请求使用新值，后端后续的状态事件继续生效。宿主页面使用 [`useAgent().setState`](/reference/use-agent.md)，输入框使用 [`useComposer`](/reference/use-composer.md)。

## 高频实战用法

### 1. 读取 AG-UI 共享 `state` 渲染后台任务进度

```tsx
import { useAgentRuntime } from '@za38.03/agent-ui-runtime';

interface JobState {
  jobs?: Record<string, { stageProgress: number; eta?: string }>;
}

export function JobEtaLabel({ jobId }: { jobId: string }) {
  const job = useAgentRuntime((snapshot: AgentRuntimeSnapshot<JobState>) =>
    snapshot.state?.jobs?.[jobId],
  );
  if (!job) return null;
  return <span>进度 {Math.round(job.stageProgress * 100)}%（{job.eta ?? '计算中'}）</span>;
}
```

### 2. 在自定义审批条中读取并提交待处理 `interrupts`

```tsx
import { useAgentRuntime } from '@za38.03/agent-ui-runtime';

export function InterruptBanner() {
  const runtime = useAgentRuntime();
  const pending = useAgentRuntime(snapshot => snapshot.interrupts[0]);

  if (!pending) return null;

  return (
    <div>
      <span>需要确认：{pending.message ?? pending.reason}</span>
      <button
        type="button"
        onClick={() =>
          void runtime.resumeInterrupts([
            { interruptId: pending.id, status: 'resolved', payload: { approved: true } },
          ])
        }
      >
        同意继续
      </button>
    </div>
  );
}
```

## 相关链接

- [AG-UI 协议：审批与中断恢复](/protocol/approval-and-interrupt.md) · [后台任务进度插件](/plugins/job-progress-message.md)
- [`useConversation`](/reference/use-conversation.md) · [`usePluginActions`](/reference/use-plugin-actions.md)
