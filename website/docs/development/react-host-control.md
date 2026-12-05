---
title: "用业务页面控制 Agent"
description: Code-First 指南：在 React 业务页面中用 AgentUIProvider 与 useAgent 打开助手、发送消息、停止生成、切换会话与监听事件。
---

# 用业务页面控制 Agent

想让业务页面上的按钮直接驱动 AI 助理（例如点“AI 分析当前工单”展开右侧助手并自动提问，或停止生成、新建会话），只需两步：**用 `<AgentUIProvider>` 包住业务组件和 `<Agent />`，再用 [`useAgent()`](/reference/use-agent) 读写状态并调用操作。**

<span id="接入位置"></span>
<span id="示例代码provider-接入"></span>
<span id="示例代码业务按钮联动"></span>

## 完整可复制示例

把下面代码放入业务页面（例如招行客户服务工作台或工单详情页），替换 `endpoint` 即可运行：

```tsx
import { useState, type ReactNode } from 'react';
import { AgentUIProvider, useAgent } from '@za38.03/agent-ui-runtime';
import { Agent } from './agent-ui';
import './host-control.css';

export function TicketWorkspace({ children }: { children: ReactNode }) {
  return (
    <AgentUIProvider>
      <TicketPage>{children}</TicketPage>
    </AgentUIProvider>
  );
}

function TicketPage({ children }: { children: ReactNode }) {
  const agent = useAgent();
  const ready = useAgent(s => s.status === 'ready');
  const busy = useAgent(
    s =>
      s.runtime?.run.status === 'running' ||
      s.runtime?.run.status === 'awaiting-input',
  );
  const [open, setOpen] = useState(true);
  const [sendFailed, setSendFailed] = useState(false);

  async function analyzeCurrentTicket() {
    setOpen(true);
    setSendFailed(false);
    try {
      await agent.sendMessage('请分析当前工单的异常原因并给出回复建议', {
        ctx: { scene: 'ticket-detail' },
      });
    } catch {
      setSendFailed(true);
    }
  }

  return (
    <>
      <div className="host-assistant-actions">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => void analyzeCurrentTicket()}
        >
          {busy ? '分析中…' : 'AI 分析当前工单'}
        </button>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="business-assistant"
          onClick={() => setOpen(v => !v)}
        >
          {open ? '收起助手' : '展开助手'}
        </button>
      </div>

      {sendFailed && <p role="alert">发送失败，请稍后重试。</p>}

      <div className="split-workspace" data-assistant-open={open}>
        <section>{children}</section>
        {/* 用 hidden 隐藏以保持 Agent 挂载，收起期间后台回复不会中断 */}
        <aside id="business-assistant" className="agent-pane" hidden={!open}>
          <Agent
            endpoint="/api/agent"
            locale="zh-CN"
            onError={error => console.error('AGENT_UI_HOST_ERROR', error)}
          />
        </aside>
      </div>
    </>
  );
}
```

```css
/* host-control.css */
.host-assistant-actions { display: flex; gap: 12px; }
.split-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 380px;
  height: 640px;
}
.split-workspace[data-assistant-open="false"] {
  grid-template-columns: minmax(0, 1fr);
}
.agent-pane { min-width: 0; min-height: 0; height: 100%; }
.agent-pane[hidden] { display: none; }
@media (max-width: 720px) {
  .split-workspace { grid-template-columns: minmax(0, 1fr); height: auto; }
  .agent-pane { height: 600px; }
}
```

:::tip 两条必记规则
1. **显隐用 `hidden` / CSS，不要条件卸载**：写 `{open && <Agent />}` 会在收起时卸载会话并终止后台生成。如希望收起时顺便停止生成，在点击回调里先判断 `agent.getSnapshot().status === 'ready'` 再调用 `agent.abortRun()`。
2. **单 Provider 只放一个 `<Agent />`**：同页需挂载多个独立助手时，使用 [`<AgentUIAgentProvider>`](/reference/agent-ui-provider) 和 [`useAgents()`](/reference/use-agents)，见[多 Agent 与工作流入口](./multiple-agents)。
:::

## 常用控制操作 {#其他方法示例}

以下片段均在 `<AgentUIProvider>` 内部通过 `const agent = useAgent()` 调用。完整方法列表见 [`useAgent` 参考](/reference/use-agent)。

### 修改共享状态或填入草稿

```tsx
const agent = useAgent<{ ticketId?: string }>();
agent.setState(previous => ({ ...previous, ticketId: 'T100' }));
agent.composer.setText('请分析当前工单');
// 此时尚未发送；提交时调用 await agent.sendComposer()
```

共享状态随下一次请求发送，输入框草稿可继续由用户编辑。附件、引用、听写和重置方法见 [`useAgent` 参考](/reference/use-agent#修改共享-state-与输入框)。插件组件内使用 [`useComposer`](/reference/use-composer) 操作同一份草稿，无需额外包裹组件。

### 停止运行 {#停止运行}

```tsx
function stop() {
  if (agent.getSnapshot().status === 'ready') {
    agent.abortRun();
  }
}
```

### 新建会话后提问 {#新建会话后提问}

```tsx
async function askInNewConversation(prompt: string) {
  await agent.startNewConversation();
  await agent.sendMessage(prompt);
}
```

### 提交审批或补充信息 {#提交审批或补充信息}

```tsx
async function answerInterrupt(interruptId: string, approved: boolean) {
  await agent.resumeInterrupts([
    { interruptId, status: 'resolved', payload: { approved } },
  ]);
}
```

- `interruptId` 必须与当前待处理中断的 `id` 一致；取消处理传 `status: 'cancelled'`；一次暂停包含多个中断时需全部一起提交。
- 后端协议见[审批与中断恢复](/protocol/approval-and-interrupt)，工具卡片内审批见[工具调用卡片](/plugins/tool-result#操作确认)。

### 观察运行状态和事件 {#观察运行状态和事件}

```tsx
import { useAgent, useAgentEvent } from '@za38.03/agent-ui-runtime';

export function RunObserver({ onRunEnd }: { onRunEnd: (status: string) => void }) {
  const status = useAgent(s => s.runtime?.run.status ?? 'idle');
  useAgentEvent('run-end', ({ run }) => onRunEnd(run.status));
  return <output>{status}</output>;
}
```

- 判断一次回复是否成功需结合 `run.status`、`run.error` 和 `interrupts`；`sendMessage` Promise resolve 或 `run-end` 不单独代表成功。
- 订阅后端下发的 `CUSTOM` 业务事件请用 [`useAgentAppEvent`](/reference/use-agent-events)。

## 实际效果预览 {#示例编辑页面助理集成}

下面三张截图来自 `examples/creator-embedded-host`（嵌入式模板 + violet 主题 + 本地 Mock）：

1. **收起助理**：隐藏右侧面板，编辑区自动占满宽度，右上角保留操作按钮。

![助理收起后，业务页面右上角保留打开助理按钮](/images/integration/host-assistant-closed.png)

2. **点击“打开助理”**：原地展示已挂载的助理，不触发新请求。

![点击业务页面的打开助理按钮，右侧显示嵌入式助理](/images/integration/host-assistant-open.png)

3. **点击“让助理分析”**：自动展开面板并向当前会话发送提问，生成期间按钮自动禁用。

![业务分析按钮打开助理并发送消息，生成期间按钮禁用](/images/integration/host-assistant-message.png)

接入真实业务时，通过 [`<Agent getRunContext={...} />`](/development/agent-options#传入业务上下文) 或 [`ctx`](/development/business-context#业务参数-ctx) 把当前页面的工单/表单数据带给后端。
