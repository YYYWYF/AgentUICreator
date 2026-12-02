# Agent 工作状态（agent-status-message）

## 功能与效果


![任务状态界面](/images/plugins/agent-status-message.png)

图中的工具已完成，图标变为勾号；“正在分析工作区”仍是工具参数提供的说明，不用于推断运行状态。

将一次状态工具调用展示为工作状态卡片。说明文字来自工具参数，工作中、等待中和完成状态由工具生命周期自动决定。

### 随工具状态更新

工具运行中显示工作状态，需要用户操作时显示等待状态，工具完成后显示完成状态。业务代码无需再为同一次调用维护一份展示状态。

插件根据当前工具状态更新图标和表现。服务端写入的说明文字可以解释正在进行的业务，例如“正在分析工作区”。

### 显示说明和耗时

状态说明读取工具参数中的 `label`；提供 `elapsed` 时同时展示耗时文字。耗时是服务端传入的内容，插件不会自行启动计时器或从说明文字推测进度。

### 错误与无效参数显示工具详情

工具报错、处于未完成状态，或参数不能解析为有效状态说明时，插件回到通用工具详情。错误不会被一张普通的完成状态卡片掩盖。

## 数据来源与显示条件

### 接入状态工具 \{#显示条件与数据来源}

当前默认注册名仍为 `mock_agent_status`；服务端要使用此准确工具名，或在项目应用层显式调整具名工具注册。文案来自工具参数。以下按顺序列出本插件需要的事件；通用运行事件和 SSE 包装见[共用格式](/plugins/ag-ui-data.md#共用的-sse-格式)。

```jsonl
{"type":"TOOL_CALL_START","toolCallId":"call-1","toolCallName":"mock_agent_status"}
{"type":"TOOL_CALL_ARGS","toolCallId":"call-1","delta":"{\"label\":\"正在分析工作区\",\"elapsed\":\"0:12\"}"}
{"type":"TOOL_CALL_END","toolCallId":"call-1"}
{"type":"TOOL_CALL_RESULT","messageId":"result-1","toolCallId":"call-1","role":"tool","content":"{\"applied\":true}"}
```

`label` 必须是非空字符串，`elapsed` 可省略，提供时也须为非空字符串。`elapsed` 只展示服务端文案，不自动计时。工作中、等待中、完成状态由当前工具调用生命周期推导；`applied` 只是示例结果，不驱动状态。错误、未完成或参数无效时回退工具详情。


`renderStatus(view, tool)` 提供这张状态卡片的 `state`、`label` 和可用的耗时文字，并保留原工具调用。可以组合业务状态卡片或操作按钮。读取整个会话的运行和共享业务状态，另见[通用取数入口](/development/plugin-interaction.md#按需求找入口)。

## 常见定制





### 调整状态卡片间距


在已有消息插件入口调整留白，状态继续从工具生命周期推导：

```tsx fold height=180
import type { ComponentProps } from 'react';
import { AgentStatusMessagePlugin as Implementation } from '@za38.03/agent-ui-plugins/agent-status-message';

export function AgentStatusMessagePlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props}
    style={{ ...props.style, padding: 12 }} />;
}
```

### 使用业务状态版式 \{#自定义状态内容}


需要换成项目已有的状态组件时，`renderStatus` 收到已解析的状态说明、耗时和生命周期状态。下面保留默认状态展示，只为它增加业务容器：

```tsx fold height=180
import type { ComponentProps } from 'react';
import { AgentStatusMessagePlugin as Implementation } from '@za38.03/agent-ui-plugins/agent-status-message';
import { AgentStatus } from '@za38.03/agent-ui-plugins';

export function AgentStatusMessagePlugin(props: ComponentProps<typeof Implementation>) {
  return <Implementation {...props}
    renderStatus={status => <section className="project-status"><AgentStatus {...status} /></section>} />;
}
```

需要完全替换内容时也在这里组合；原始参数校验和错误回退仍由插件处理。

***

## 属性与 API



### API

以下选项用于定制已有工具展示。当前工具的参数、结果和运行状态由原入口提供，正常使用无需重新构造它们。

| 属性              | 类型                                                                                    | 省略时 / 用途                                   |
| --------------- | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| `renderStatus?` | `(props: ConversationAgentStatusProps, tool: ConversationToolCallProps) => ReactNode` | 自定义状态内容                                    |
| `Fallback?`     | `ComponentType<ConversationToolCallProps>`                                            | 默认 `ConversationToolResult`；错误、未完成或数据无效时使用 |

#### 当前工具调用的数据与操作

`renderStatus(view, tool)` 中，`view` 是解析后的状态文案与耗时，`tool` 是原工具调用。用 `tool.toolCallId` 关联业务任务；状态卡片的显示文字由 `view` 提供，原始 `args` / `result` 仍需按业务结构收窄。

公共字段、状态判断和操作回调见[工具调用参数](/plugins/tool-result.md#当前工具调用的数据与操作)。



