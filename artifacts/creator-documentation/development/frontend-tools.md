# 自定义工具卡片与前端工具

如果每次回复的字段、布局和操作由 Agent 服务决定，见[用 A2UI 展示交互卡片](/development/a2ui.md)。

所有工具扩展统一通过 `<Agent toolkit={...} />` 注册，按 `type` 分为 3 种：

| 使用场景                  | `type`       | 核心字段                                             |
| --------------------- | ------------ | ------------------------------------------------ |
| 自定义后端工具的卡片 UI         | `'backend'`  | `render`（可选 `display: 'standalone' \| 'inline'`） |
| 在对话中渲染表单或选项，等待用户提交后继续 | `'human'`    | `parameters` + `render`（组件内调用 `addResult()`）     |
| 由 Agent 直接调用前端方法或业务接口 | `'frontend'` | `parameters` + `execute`（可选 `render`）            |

> 扩展 `toolkit` 时务必展开 `...agentUIProject.baseConversationToolkit`，以保留内置工具渲染器。

## 1. 自定义后端工具卡片（`type: 'backend'`）

按后端 AG-UI 事件的 `toolCallName` 注册展示组件；`display: 'standalone'` 独立成卡片，`'inline'`（默认）归入工具分组：

```tsx
import type { ConversationToolkit } from '@za38.03/agent-ui-plugins';
import { Agent } from './agent-ui';
import { agentUIProject } from './agent-ui/application/project-config';
import { OrderTool } from './OrderTool';

const toolkit = {
  ...agentUIProject.baseConversationToolkit,
  bash: { type: 'backend', display: 'standalone' },
  query_order: { type: 'backend', display: 'standalone', render: OrderTool },
} satisfies ConversationToolkit;

<Agent endpoint="/api/agent" toolkit={toolkit} />;
```

`render` 默认替换整张工具卡片。其接收的 `ConversationToolCallProps` 自动包含 `toolCallId`、`toolName`、`args`、`status`、`result`（含流式中间结果与 `isPreliminary`）、`isError`，以及在消息渲染作用域内附带的 `messageId` 和 `partIndex`（所属消息 `content` 中从 0 开始的位置，不受视觉分组影响）。如果只想替换结果区域、保留默认标题/参数/审批外壳，复用 `ConversationToolResult`：

```tsx
import { ConversationToolResult, type ConversationToolCallProps, type ToolResultProps } from '@za38.03/agent-ui-plugins';
import { OrderResultView } from './components/OrderResultView';

function OrderResult({ result }: ToolResultProps) {
  return <OrderResultView data={result.value} />;
}

export function OrderTool(props: ConversationToolCallProps) {
  return <ConversationToolResult {...props} components={{ Result: OrderResult }} />;
}
```

更多结果区定制见[工具调用卡片](/plugins/tool-result.md#业务渲染)。

## 2. 渲染交互组件并等待用户提交（`type: 'human'`）

让 Agent 展示一个表单或选项，等用户确认后再把结果回传给后端继续生成（内置[询问用户](/plugins/ask-user-question.md)同理）：

```tsx
const toolkit = {
  ...agentUIProject.baseConversationToolkit,
  select_item: {
    type: 'human',
    display: 'standalone',
    description: '显示选择界面，等待用户选择一项',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    render: SelectItemTool,
  },
} satisfies ConversationToolkit;
```

### 在组件中提交结果 \{#2-在组件中提交结果}

```tsx
import { useConversationCanAnswerToolCall, type ConversationToolCallProps } from '@za38.03/agent-ui-plugins';
import { BusinessSelector } from './components/BusinessSelector';

export function SelectItemTool({ args, result, status, addResult }: ConversationToolCallProps) {
  const canAnswer = useConversationCanAnswerToolCall();
  const waiting = status.type === 'requires-action' && canAnswer && result === undefined;

  return (
    <BusinessSelector
      input={args}
      result={result}
      onConfirm={waiting ? selected => addResult?.(selected) : undefined}
    />
  );
}
```

历史记录回放时也会渲染该组件，根据 `result` 展示已选结果、不要在渲染时触发副作用。

<figure className="plugin-preview">

![内置询问用户工具的题目和可选答案](/images/plugins/human-interaction-question.png)

<figcaption>human 类型交互卡片示例：等待用户提交后继续当前会话。</figcaption>
</figure>

## 3. 让 Agent 调用前端页面方法（`type: 'frontend'`）

```tsx
import { useMemo } from 'react';
import type { ConversationToolkit } from '@za38.03/agent-ui-plugins';
import { Agent } from './agent-ui';
import { agentUIProject } from './agent-ui/application/project-config';
import { OpenTicketToolCard } from './components/OpenTicketToolCard';

export function PageAgent({ openTicket }: { openTicket: (id: string) => Promise<void> }) {
  const toolkit = useMemo(() => ({
    ...agentUIProject.baseConversationToolkit,
    open_ticket: {
      type: 'frontend',
      description: '在页面中打开指定工单',
      parameters: {
        type: 'object',
        properties: { ticketId: { type: 'string' } },
        required: ['ticketId'],
        additionalProperties: false,
      },
      async execute({ ticketId }) {
        await openTicket(String(ticketId));
        return { opened: ticketId };
      },
      render: OpenTicketToolCard, // 省略则使用默认工具卡片
    },
  } satisfies ConversationToolkit), [openTicket]);

  return <Agent endpoint="/api/agent" toolkit={toolkit} />;
}
```

- `frontend` 工具名需小写字母开头（仅限小写字母、数字和下划线，≤ 64 字符）。
- 停止对 Agent 开放某个前端工具但仍保留历史卡片展示，给该条目加 `disabled: true`。
- 如果已有通过 `frontendTools` 注册的工具，只需在 `toolkit` 里加同名 `type: 'backend'` 条目配 `render` 即可定制展示。
