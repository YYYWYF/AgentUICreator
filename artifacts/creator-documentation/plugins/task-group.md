# SubAgent 任务与结果（task-group）

## 功能与效果


![嵌套任务界面](/images/plugins/task-group.png)

展开后的任务区域保留子任务过程与结果，任务状态继续跟随原有运行更新。

将同一回答中的嵌套任务展示为任务卡片，汇总运行情况，并支持展开查看子任务过程与结果。

### 展示单个或多个任务

同组只有一个任务时直接显示任务卡片；多个任务时增加总数和运行、等待、失败数量的摘要，并分批展示任务。任务较多时，用户可以通过“显示更多”继续查看。

任务归属来自现有会话中的父工具调用与子任务标识，插件不会因为普通工具名称里包含“任务”就自行创建子任务。

### 随任务生命周期更新

卡片显示任务状态、任务说明和专家名。任务说明和专家名共用一行，较短的一侧会把剩余空间留给另一侧。文字较长时，悬停在对应位置即可查看全文。子任务内容继续更新时，已展开的记录也跟随更新。

子消息中的错误、父任务错误和已有结果会保留在卡片中，避免一条结束摘要掩盖子任务的失败。

### 展开查看子任务过程与结果

有子消息或任务结果时，点击标题展开或收起详情（任务结果随展开状态显示）；两者都没有时，标题不提供无内容的展开操作。嵌套任务继续使用任务卡片呈现，普通工具使用现有工具展示。

任务处于运行中或等待处理时，卡片会自动展开以展示实时输出（期间若用户手动收起，后续更新不会将其强制重新展开）；任务结束后自动收起，用户之后仍可点击标题重新展开查看完整过程与结果。展开状态按当前对话中的任务路径区分，父消息更新时不会反复重置用户的阅读选择。这是当前页面会话中的状态，不表示已跨刷新保存。

### 区分当前操作与只读记录

当前任务卡片需要用户处理、且现有调用提供可用操作时，卡片保留原审批或继续入口。展开的子任务记录以只读方式查看，不会在历史记录里重新提交审批或继续已结束的运行。

## 接入嵌套任务消息 \{#显示条件与数据来源}

先创建父工具调用，再通过 `parentToolCallId` 关联 SubAgent。子消息使用同一个 `subagentRunId`。以下按顺序列出本插件需要的事件；通用运行事件和 SSE 包装见[共用格式](/plugins/ag-ui-data.md#共用的-sse-格式)。

```jsonl
{"type":"TOOL_CALL_START","toolCallId":"delegate-1","toolCallName":"delegate_specialist"}
{"type":"TOOL_CALL_ARGS","toolCallId":"delegate-1","delta":"{\"task\":\"检索政策\",\"subagent_type\":\"researcher\"}"}
{"type":"TOOL_CALL_END","toolCallId":"delegate-1"}
{"type":"SUBAGENT_STARTED","subagentRunId":"research-1","parentToolCallId":"delegate-1","name":"资料研究员"}
{"type":"TEXT_MESSAGE_START","messageId":"child-answer-1","role":"assistant","subagentRunId":"research-1"}
{"type":"TEXT_MESSAGE_CONTENT","messageId":"child-answer-1","delta":"已找到相关政策。","subagentRunId":"research-1"}
{"type":"TEXT_MESSAGE_END","messageId":"child-answer-1","subagentRunId":"research-1"}
{"type":"SUBAGENT_FINISHED","subagentRunId":"research-1","outcome":{"type":"success"},"result":{"summary":"检索完成"}}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"delegate-1","role":"tool","content":"{\"summary\":\"检索完成\"}"}
```

`delegate_specialist` 是示例业务工具名，可换成业务实际使用的名称。界面按父工具和子任务的 ID 关联消息，将子任务内容显示在对应的任务分组中。完整展示需要父工具调用、子任务生命周期及带归属的消息内容。

多个同级任务分别使用各自的父工具 ID 与 SubAgent 运行 ID。失败时使用 `SUBAGENT_ERROR`（含 `subagentRunId`、`message`），保留已经产生的子消息；父工具结果和终态仍需由后端如实提供。这些事件通过当前会话的 AG-UI 连接发送。

## 常见定制





### 调整任务组所在区域 \{#调整任务组样式}


在已有任务组入口增加项目样式类，保留任务分组和运行环境的绑定：

```tsx fold height=180
import type { ComponentProps } from 'react';
import { TaskGroupPlugin as Implementation } from '@za38.03/agent-ui-plugins/task-group';
import { usePluginRenderScope } from '@za38.03/agent-ui-plugins';

export function TaskGroupPlugin(props: ComponentProps<typeof Implementation>) {
  const scope = usePluginRenderScope<Partial<ComponentProps<typeof Implementation>>>();
  if (scope?.kind !== 'conversation.task-group') return null;
  return <Implementation {...scope.value} {...props}
    className="project-task-group" />;
}
```

状态摘要、子任务记录、结果和操作入口继续由插件提供。

### 为默认任务组增加容器 \{#包装已有任务组组件}


需要调整整组任务所在的布局时，在 `renderGroup` 中复用默认任务组：

```tsx fold height=180
import type { ComponentProps } from 'react';
import { TaskGroupPlugin as Implementation } from '@za38.03/agent-ui-plugins/task-group';
import { usePluginRenderScope } from '@za38.03/agent-ui-plugins';
import { ConversationTaskGroup } from '@za38.03/agent-ui-plugins';

export function TaskGroupPlugin(props: ComponentProps<typeof Implementation>) {
  const scope = usePluginRenderScope<Partial<ComponentProps<typeof Implementation>>>();
  if (scope?.kind !== 'conversation.task-group') return null;
  return <Implementation {...scope.value} {...props}
    renderGroup={group => <section className="project-task-area"><ConversationTaskGroup {...group} /></section>} />;
}
```

完全替换任务内容时，子消息、错误、结果和可操作状态也需要由新内容表达。只加容器无需重新接入任务展开状态。

***

## 属性与 API



### API

以下选项用于定制已有分组展示。当前分组与内部消息由会话提供，正常使用无需重新组织这些数据。

| 属性             | 类型                                                                   | 省略时 / 用途        |
| -------------- | -------------------------------------------------------------------- | --------------- |
| `group?`       | `unknown`                                                            | 会话运行环境提供的当前任务分组 |
| `className?`   | `string`                                                             | 默认任务组的样式类       |
| `renderGroup?` | `(props: ComponentProps<typeof ConversationTaskGroup>) => ReactNode` | 替换整个任务组         |

仅公开上述外观参数，没有根级 `style` 或任意 DOM 属性。

#### useTaskDisclosure 返回值

| 成员             | 类型                                       | 用途                                                   |
| -------------- | ---------------------------------------- | ---------------------------------------------------- |
| `scope`        | `string[]`                               | 当前嵌套任务路径，传给后代的 `TaskDisclosureScopeContext.Provider` |
| `open`         | `boolean \| undefined`                   | 有现有 Provider 时为受控展开状态；缺失时为 `undefined`               |
| `onOpenChange` | `((open: boolean) => void) \| undefined` | 保存该路径的展开状态；缺少 Provider 时不提供                          |



#### 自定义任务的展开状态 \{#hook}

默认任务卡片已经管理展开状态。完全自定义任务记录时，可复用下面的绑定。

自定义嵌套任务卡片需要在重新渲染后保持展开状态时，从 `@za38.03/agent-ui-runtime/plugin-api` 导入 `useTaskDisclosure(toolCallId)`。传入当前任务的真实工具调用 ID，使用返回的 `open` / `onOpenChange` 控制展开，并把 `scope` 传给后代任务。

以下容器放在现有任务 renderer 内，`title` 来自任务数据或项目文案：

```tsx
import type { ReactNode } from 'react';
import { TaskDisclosureScopeContext, useTaskDisclosure }
  from '@za38.03/agent-ui-runtime/plugin-api';

export function TaskDetails({ toolCallId, title, children }: {
  toolCallId: string;
  title: string;
  children: ReactNode;
}) {
  const disclosure = useTaskDisclosure(toolCallId);
  return <TaskDisclosureScopeContext.Provider value={disclosure.scope}>
    <details open={disclosure.open}
      onToggle={event => disclosure.onOpenChange?.(event.currentTarget.open)}>
      <summary>{title}</summary>
      {children}
    </details>
  </TaskDisclosureScopeContext.Provider>;
}
```

展开值按任务嵌套路径区分；切换 Thread 后不沿用上一会话的状态。只调整默认任务卡片时，使用前面的 `renderGroup`，不需要自行接入该 Hook。
