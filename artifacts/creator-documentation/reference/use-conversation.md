# `useConversation`

`useConversation` 是插件内部读取当前会话消息、运行状态、当前消息发言者（`speaker`）以及会话列表状态的主 Hook。

## 导入与签名

```ts
import {
  useConversation,
  type ConversationState,
  type ConversationThreadController,
  type ConversationThreadSnapshot,
} from '@za38.03/agent-ui-plugins';

// 无参数：返回命令式句柄，不自动订阅状态更新
function useConversation(): ConversationThreadController;

// 传 selector：精确订阅目标字段（Object.is 比较）
function useConversation<T>(selector: (state: ConversationState) => T): T;
```

## 最小示例

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function MessageCounter() {
  const count = useConversation(state => state.thread.messages.length);
  const isRunning = useConversation(state => state.thread.isRunning);

  return (
    <span>
      共 {count} 条消息{isRunning ? '（回复中…）' : ''}
    </span>
  );
}
```

## 参数与返回值

### 无参数模式：`ConversationThreadController`

| 方法                    | 签名                                     | 说明                                                   |
| --------------------- | -------------------------------------- | ---------------------------------------------------- |
| `getSnapshot()`       | `() => ConversationThreadSnapshot`     | 立即读取 `{ messages, state?, isRunning }`，适合在点击回调中按需取数。 |
| `subscribe(listener)` | `(listener: () => void) => () => void` | 命令式监听消息与元数据变更，返回取消订阅函数。                              |

### Selector 模式：`ConversationState`

:::warning 必须选择具体字段
不要写 `useConversation(state => state)`（会抛出 `CONVERSATION_SELECTOR_MUST_SELECT_FIELD`），也不要在 selector 内每次返回新对象或新数组。
:::

| 路径                       | 类型                                                         | 说明                                   |
| ------------------------ | ---------------------------------------------------------- | ------------------------------------ |
| `state.thread.messages`  | `readonly ConversationMessageView[]`                       | 当前会话消息列表，包含已投影的 `speaker` 与流式工具中间结果。 |
| `state.thread.isRunning` | `boolean`                                                  | 当前会话是否正在生成回复。                        |
| `state.thread.state`     | `unknown`                                                  | 当前会话的 AG-UI 共享状态快照。                  |
| `state.message.speaker`  | `MessageSpeaker \| null \| undefined`                      | 仅在消息渲染作用域内有效：当前消息的发言者信息（名称、头像、角色）。   |
| `state.message.isCopied` | `boolean`                                                  | 仅在消息作用域内有效：当前消息是否刚被复制。               |
| `state.threads`          | `{ isLoading, threadIds, archivedThreadIds, threadItems }` | 侧栏会话列表状态。                            |
| `state.threadListItem`   | `{ status?, isRunning?, custom? }`                         | 仅在会话列表项作用域内有效：当前列表项状态。               |

## 高频实战用法

### 1. 在按钮点击时读取完整会话消息（不触发重渲染）

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function ExportTranscriptButton() {
  const conversation = useConversation();

  function exportJson() {
    const { messages } = conversation.getSnapshot();
    console.log('导出消息条数：', messages.length);
  }

  return <button type="button" onClick={exportJson}>导出对话记录</button>;
}
```

### 2. 在消息作用域内读取多专家发言者 `speaker`

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function ExpertTag() {
  const speaker = useConversation(state => state.message.speaker);
  if (!speaker?.name) return null;
  return <span className="expert-badge">{speaker.name}</span>;
}
```

## 相关链接

- [消息发言者与专家切换](/development/message-speaker.md) · [插件联动与取数](/development/plugin-interaction.md)
- [`useResponse`](/reference/use-response.md) · [`useComposer`](/reference/use-composer.md) · [`useAgentRuntime`](/reference/use-agent-runtime.md)
