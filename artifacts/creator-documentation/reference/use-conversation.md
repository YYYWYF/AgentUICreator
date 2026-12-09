# `useConversation` / `useConversationEvent`

`useConversation` 是插件内部读取会话、当前消息、当前内容块与会话列表状态，以及执行单条消息操作的主 Hook；`useConversationEvent` 用于订阅前端运行时事件（输入框、消息与会话生命周期）。

## 导入与签名

```ts
import {
  useConversation,
  useConversationEvent,
  type ConversationState,
  type ConversationOptionalState,
  type ConversationThreadController,
  type ConversationThreadSnapshot,
  type ConversationMessageController,
  type ConversationMessageState,
  type ConversationPartState,
  type ConversationEventMap,
  type ConversationEventOptions,
} from '@za38.03/agent-ui-plugins';

// 无参数：返回命令式句柄，不自动订阅状态更新
function useConversation(): ConversationThreadController;

// 传 selector：精确订阅目标字段（Object.is 比较）
function useConversation<T>(selector: (state: ConversationState) => T): T;

// 订阅当前运行时发出的前端事件，卸载或参数变化时自动清理
function useConversationEvent<K extends keyof ConversationEventMap>(
  event: K,
  listener: (payload: ConversationEventMap[K]) => void,
  options?: ConversationEventOptions,
): void;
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

| 方法                    | 签名                                                      | 说明                                      |
| --------------------- | ------------------------------------------------------- | --------------------------------------- |
| `getSnapshot()`       | `() => ConversationThreadSnapshot`                      | 立即读取消息、运行/加载状态、能力和建议等会话快照，适合在点击回调中按需取数。 |
| `subscribe(listener)` | `(listener: () => void) => () => void`                  | 命令式监听消息与元数据变更，返回取消订阅函数。                 |
| `message(messageId?)` | `(messageId?: string) => ConversationMessageController` | 按 ID 取得单条消息的操作句柄；省略 ID 时必须位于消息渲染作用域。    |

### Selector 模式：`ConversationState`

:::warning 必须选择具体字段
选择具体字段；返回 `state` 或 `state.optional` 会抛出 `CONVERSATION_SELECTOR_MUST_SELECT_FIELD`。selector 也应保持对象和数组引用稳定。
:::

| 路径                                             | 类型                                          | 说明                                                                                      |
| ---------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `state.thread.threadId`                        | `string \| undefined`                       | 当前渲染范围内的会话身份；与当前选中会话可能不同。无法确认身份时为 `undefined`。                                          |
| `state.thread.messages`                        | `readonly ConversationMessageView[]`        | 当前会话消息列表，包含已投影的 `speaker` 与流式工具中间结果。                                                    |
| `state.thread.isRunning`                       | `boolean`                                   | 当前会话是否正在生成回复。                                                                           |
| `state.thread.isEmpty`                         | `boolean`                                   | 当前会话是否为空；沿用运行时定义。                                                                       |
| `state.thread.isLoading`                       | `boolean`                                   | 当前会话是否正在加载历史。                                                                           |
| `state.thread.isDisabled` / `isSendDisabled`   | `boolean`                                   | 会话整体交互、发送策略的禁用状态。                                                                       |
| `state.thread.hasEarlier` / `isLoadingEarlier` | `boolean`                                   | 是否有更早消息、是否正在加载更早消息。                                                                     |
| `state.thread.canResume`                       | `boolean \| undefined`                      | 当前运行时提供的恢复状态；缺失时不推断为可恢复。                                                                |
| `state.thread.capabilities`                    | `ConversationThreadCapabilities`            | 编辑、重试、分支、取消、附件、反馈、工具回答等能力开关。支持某能力不代表当前操作已满足运行/禁用条件。                                     |
| `state.thread.suggestions`                     | `readonly ConversationThreadSuggestion[]`   | 后续提问建议，包含 `prompt` 和可选 `title`、`label`。                                                 |
| `state.thread.state`                           | `unknown`                                   | 当前会话的 AG-UI 共享状态快照。                                                                     |
| `state.message.id`                             | `string`                                    | 当前消息 ID；在消息渲染作用域内读取。                                                                    |
| `state.message.runId`                          | `string \| undefined`                       | 创建这条回答的运行 ID，后续轮次不会替换它；缺少历史归属信息时为 `undefined`。                                          |
| `state.message.role`                           | `'user' \| 'assistant' \| 'system'`         | 当前消息的角色。                                                                                |
| `state.message.createdAt`                      | `Date`                                      | 当前消息的创建时间。                                                                              |
| `state.message.content`                        | `readonly ConversationMessageContentPart[]` | 消息内容，按 `type` 区分文本、推理、工具调用、文件等；业务参数仍需收窄。                                                |
| `state.message.parts`                          | `readonly ConversationMessagePartState[]`   | 整条消息各个内容块的只读视图，包含各自状态、所属消息 ID 和原始位置；在消息渲染作用域内读取。                                        |
| `state.message.status`                         | `ConversationMessageStatus \| undefined`    | 助手消息的生成状态；用户和系统消息可能没有此字段。                                                               |
| `state.message.index` / `parentId`             | `number` / `string \| null`                 | 在当前会话中的位置和父消息 ID。                                                                       |
| `state.message.isLast`                         | `boolean`                                   | 是否为当前会话的最后一条消息。                                                                         |
| `state.message.branchNumber` / `branchCount`   | `number`                                    | 当前分支编号与分支数量。                                                                            |
| `state.message.speaker`                        | `MessageSpeaker \| null \| undefined`       | 仅在消息渲染作用域内有效：当前消息的发言者信息（名称、头像、角色）。                                                      |
| `state.message.isCopied`                       | `boolean`                                   | 仅在消息作用域内有效：当前消息是否刚被复制。                                                                  |
| `state.message.isHovering`                     | `boolean`                                   | 当前消息是否处于悬停状态。                                                                           |
| `state.message.composer`                       | `ConversationMessageEditState`              | 该消息的编辑草稿：`isEditing`、`text`、`canSend`、`isEmpty`；与新消息输入框分开。                              |
| `state.part`                                   | `ConversationPartState`                     | 仅在内容渲染作用域内有效：当前 part 的内容、状态、所属消息与位置。                                                    |
| `state.threads`                                | `ConversationThreadListState`               | 会话列表状态：当前/新会话 ID、普通/归档列表、分页加载、`hasMore`、`loadError` 和 `switchError`。                    |
| `state.threadListItem`                         | `ConversationThreadListItemState`           | 当前或继承的列表项：ID、远端 ID、标题、时间、状态、自定义数据和运行状态。列表行内表示该行；其他位置可能继承当前选中条目。                         |
| `state.optional`                               | `ConversationOptionalState`                 | 安全读取以上五种作用域：`thread`、`message`、`part`、`threads`、`threadListItem`；不存在时对应字段为 `undefined`。 |

### 可选读取与归属

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function OptionalMessageIdentity() {
  const messageId = useConversation(s => s.optional.message?.id);
  return messageId === undefined ? null : <span>{messageId}</span>;
}
```

可复用组件可以使用可选读取，包括在 Conversation Provider 外。可用时返回与严格读取相同的投影视图，保留 speaker、metadata 和流式工具结果。它只判断作用域是否存在；可用作用域发生真实错误时，错误继续抛出。

| 要判断的对象        | 读取位置                                                    |
| ------------- | ------------------------------------------------------- |
| 当前渲染范围的会话     | `state.optional.thread?.threadId`。后台固定会话或只读子消息会使用各自的范围。 |
| 当前选中的会话       | `state.optional.threads?.mainThreadId`。                 |
| 当前消息          | `state.optional.message?.id`。                           |
| 当前 part 的消息归属 | `state.optional.part?.messageId`，位置为 `index`。           |
| 当前列表行         | `state.optional.threadListItem?.id`，与选中会话无须相同。          |

例如查看列表 B 时，行内 `threadListItem.id` 可以是 B，父级 `thread.threadId` 与 `threads.mainThreadId` 仍然是选中的 A。只读子消息的会话 ID 可能是运行时提供的合成值（如 `readonly`），不要把它当成后端业务会话 ID。

作用域可以从外层继承，因此“字段可用”不代表各字段都属于同一对象。进入子消息后，消息上下文属于子消息，而尚未重新绑定的 part 可能仍来自外层；无法确认与当前消息的关联时，part 的 `messageId` / `index` 为 `undefined`。跨子组件仍需操作外层卡片时，使用外层已提供的 `messageId` / `partIndex` props。

严格读取、`getSnapshot()` 和消息操作仍要求真实作用域。无法确认消息所属会话身份时，消息控制器抛出 `CONVERSATION_MESSAGE_SCOPE_UNAVAILABLE`；切换会话后旧入口的保护仍然有效。可选读取只提供数据视图，不会创建会话或把缺失操作改成成功。

事件的 `current` 订阅同样需要对应事件源。可选字段可用于决定是否挂载监听子组件；从根观察子作用域时使用 `{ scope: 'all' }`。

## 高频实战用法

### 在工具卡片或消息组件里取得所属消息 ID

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function MessageIdentity() {
  const messageId = useConversation(state => state.message.id);
  return <span>{messageId}</span>;
}
```

`messageId` 直接推导为 `string`，无需导入上游 Hook 或做类型断言。组件必须位于消息渲染作用域内；普通页面组件应读取 `state.thread.messages`。列表和命令式快照中的消息也提供相同的 `content`、`createdAt`、`status` 数据类型，但位置、分支和交互标记属于当前消息作用域。

### 读取整条消息各个 part 的状态

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function MessagePartsStatus() {
  const parts = useConversation(state => state.message.parts);
  return <ol>{parts.map(part => (
    <li key={part.index}>{part.type}: {part.status.type}</li>
  ))}</ol>;
}
```

`parts` 与当前消息的 `content` 按原始位置一一对应，每项提供类型明确的内容、`status`、`messageId: string` 和 `index: number`。状态沿用原生运行时，不根据整条消息的状态自行推断；工具的流式中间结果与 `content` 使用相同的展示补充，最终结果优先。数组和字段为只读类型，不会把这些展示字段写回原始消息。

消息行内可直接读取全部 parts，无需逐个进入内容渲染组件。可复用组件使用 `state.optional.message?.parts`；命令式读取使用 `conversation.message(id).getSnapshot().parts`，仍遵守原有会话作用范围保护。`state.thread.messages` 中的消息仍提供内容数据，不新增各块状态。

### 在内容渲染组件里读取当前 part

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function CurrentPart() {
  const part = useConversation(state => state.part);
  if (part.type !== 'tool-call') return null;
  return <span>{part.messageId}:{part.index} / {part.toolCallId}</span>;
}
```

- `part.messageId` 为所属消息 ID，`part.index` 为该消息 `content` 中从 0 开始的位置；分组展示不改变这个位置。
- `part.status` 为当前内容的运行状态。工具内容中的 `result`、`isPreliminary` 与消息列表共享流式结果补充，最终结果优先。
- 脱离实际消息的临时内容没有可确认的归属时，`messageId` 和 `index` 为 `undefined`。
- `state.part` 必须在具体内容的渲染作用域内读取；消息行、分组容器或普通页面本身不一定提供这个作用域。

工具 renderer 的 `ConversationToolCallProps` 还提供可选 `messageId` 和 `partIndex`。通用工具卡片的自定义子组件通过 `props.tool.messageId` / `props.tool.partIndex` 读取同样的信息。它们属于展示上下文，不会写回原始消息或改变 `toolCallId`。

### 操作单条消息

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

export function MessageRetryButton({ messageId }: { messageId: string }) {
  const conversation = useConversation();
  return <button onClick={() => conversation.message(messageId).reload()}>重新生成</button>;
}
```

`conversation.message(id)` 操作当前会话中指定的消息；在消息内部也可用 `conversation.message()`。取得的句柄记录原会话和消息，不会因后来切换选择而改为操作另一条消息。若原入口已跟随选择切到其他会话，读取和操作会抛出 `CONVERSATION_MESSAGE_SCOPE_CHANGED`；应从当前会话重新取得句柄。同一控制器在同一会话中按 ID 复用句柄；不要在 React 渲染中持续创建新订阅。

| 方法                         | 作用                                                                |
| -------------------------- | ----------------------------------------------------------------- |
| `getSnapshot()`            | 读取该消息的统一 `ConversationMessageState`，包含 speaker、metadata、内容和编辑草稿。  |
| `beginEdit()`              | 打开该消息原有的编辑草稿。                                                     |
| `setEditText(text)`        | 修改该编辑草稿的正文；先调用 `beginEdit()`。                                     |
| `saveEdit()`               | 提交编辑，沿用原有消息分支和生成流程。                                               |
| `cancelEdit()`             | 取消该消息的编辑，保留原消息；不清空新消息输入框。                                         |
| `reload(options?)`         | 重新生成指定的助手消息；可传 `{ runConfig: { custom } }`。                       |
| `switchToBranch(target)`   | 传 `{ position: 'previous' \| 'next' }` 或 `{ branchId }`，切换原有消息分支。 |
| `submitFeedback(feedback)` | 提交 `{ type: 'positive' \| 'negative', comment? }`，使用已配置的反馈适配器。    |

操作方法沿用原生运行时的 `void` 返回值，表示触发操作，不表示生成或远端反馈已成功完成。通过会话运行状态、消息状态和配置的反馈适配器观察结果；不支持的能力、无效分支或缺失作用域等错误沿用运行时行为。当前消息的编辑正文可用 `useConversation(state => state.message.composer.text)` 订阅。

组件内使用 `useConversation(selector)` 订阅状态；命令式监听使用会话级的 `conversation.subscribe(listener)`，在回调中通过 `conversation.message(id).getSnapshot()` 读取目标消息，并在结束监听时调用返回的取消订阅函数。

这些是单条消息操作。整轮回复的重试与分支目标仍使用 [`useResponse`](/reference/use-response.md)，其目标是一轮回复的首条助手消息。编辑没有建立第二份草稿，也不改变消息归属或自动新建会话。

### 订阅前端运行时事件

```tsx
import { useConversationEvent } from '@za38.03/agent-ui-plugins';

export function SendObserver() {
  useConversationEvent('composer.send', payload => {
    console.log(payload.threadId, payload.messageId, payload.chars);
  });
  return null;
}
```

`useConversationEvent(event, listener, options?)` 使用最新的回调，在组件卸载、事件或作用域变化时清理旧订阅。无需手动缓存回调。

默认 `scope: 'current'` 订阅当前渲染位置中对应的事件源。例如在输入框外层读取主输入框事件，在消息行内读取该消息编辑框事件。`{ scope: 'all' }` 从所在运行时的根事件作用域观察子作用域；使用 `messageId` 区分编辑提交和普通提交。它不会跨独立 Agent 运行时订阅。

| 事件                                                                               | 主要数据                                                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `composer.textChange`                                                            | `threadId`、可选 `messageId`、`text`、`origin`（`user/recall/send/return/reset/external`）。 |
| `composer.send`                                                                  | `threadId`、可选 `messageId`、字符数 `chars`、附件数 `attachments`、可选 `suggestion`。             |
| `composer.attachmentAdd` / `composer.attachmentAddError`                         | 附件类型；失败时还提供 `reason`、`message` 和可选 `attachmentId`。                                   |
| `composer.cancel`                                                                | `threadId`。                                                                          |
| `message.reload` / `message.branchSwitched` / `message.copied` / `message.speak` | `threadId`、`messageId`。                                                              |
| `message.error`                                                                  | `threadId`、`messageId`、`reason: 'error'`。                                            |
| `thread.runStart` / `thread.runEnd` / `thread.cancelRun`                         | `threadId`。`runEnd` 也包含取消和失败，结果应读取消息与运行状态。                                           |
| `thread.initialize` / `thread.voiceStarted` / `thread.modelContextUpdate`        | `threadId`。                                                                          |
| `thread.historyWriteError`                                                       | `threadId`、`operation`、`messageIds`、`message`。                                       |
| `thread.toolApprovalAnswered`                                                    | 消息和工具调用 ID、工具名、`approved`。                                                           |
| `threads.selectionChanged`                                                       | `threadId`、`previousThreadId`。                                                       |

这些事件由现有前端运行时发出，不回放历史，也不把状态变化另行合成为事件。ID 沿用前端运行时身份；与后端业务 ID 的对应关系由应用接入负责。后端 `CUSTOM` 业务事件继续使用现有带 Schema 的业务事件接口。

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

### 3. 给前几轮回答点赞时读取那条回答的 `runId`

在回答或操作按钮的消息渲染作用域内读取：

```tsx
const messageId = useConversation(state => state.message.id);
const runId = useConversation(state => state.message.runId);
```

点赞请求使用这条消息的 `messageId` 和 `runId`。`useAgent` / `useAgentRuntime` 的 `run.id` 表示当前或最近一次运行，不用于定位前几轮回答。

列表中的 `state.thread.messages`、`conversation.getSnapshot().messages` 和 `conversation.message(messageId).getSnapshot()` 也提供相同的 `runId`。实时回答会自动关联实际请求 ID，支持 `beforeRequest` 自定义 ID；同一消息跨工具续传时保留最初的归属。

重新加载的历史回答需要后端保存并返回该信息。LangChain 历史格式使用：

```json
{ "id": "answer-1", "type": "ai", "content": "回答", "additional_kwargs": { "metadata": { "runId": "run-1" } } }
```

它会映射为 `message.metadata.custom.runId` 和 `message.runId`。历史记录没有保存 `runId` 时返回 `undefined`，不会补成当前运行 ID。

## 相关链接

- [消息发言者与专家切换](/development/message-speaker.md) · [插件联动与取数](/development/plugin-interaction.md)
- [`useResponse`](/reference/use-response.md) · [`useComposer`](/reference/use-composer.md) · [`useAgentRuntime`](/reference/use-agent-runtime.md)
