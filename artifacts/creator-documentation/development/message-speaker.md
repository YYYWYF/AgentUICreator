# 展示消息发言者的名称与头像

同一会话中不同回复可以显示不同专家的名称与头像（如先由“高级开发工程师”回复，再由“高级界面设计师”回复）。前端已内置支持，后端按约定返回 `speaker` 字段即可。

<figure className="plugin-preview">

![同一会话中的两条回复分别显示开发专家和设计专家的头像与名称](/images/development/message-speaker.png)

<figcaption>切换专家后，旧回复保留原专家的身份，新回复显示新专家的身份。</figcaption>
</figure>

## 1. 发言者字段约定

```json
{
  "id": "developer",
  "name": "高级开发工程师",
  "avatarUrl": "https://cdn.example.com/experts/developer.png"
}
```

`id` 与 `name` 必填；`avatarUrl` 可选（缺失或加载失败时显示默认图标）。

## 2. 发送时传出所选专家（可选）

如果由前端下拉框选择专家，把选中值放进 `<Agent ctx={{ expertId }} />`，后端从 `input.forwardedProps.ctx.expertId` 读取并路由到对应专家，沿用当前会话不新建 `threadId`：

```tsx
<Agent endpoint="/api/agent" ctx={{ expertId: selectedExpertId }} />
```

## 3. 实时 AG-UI 事件返回 `metadata.speaker`

在 `RUN_STARTED`、`TEXT_MESSAGE_START` 或任意主会话事件的顶层 `metadata.speaker` 返回发言者身份：

```json ag-ui
{
  "type": "RUN_STARTED",
  "threadId": "chat-001",
  "runId": "run-001",
  "metadata": {
    "speaker": {
      "id": "developer",
      "name": "高级开发工程师",
      "avatarUrl": "https://cdn.example.com/experts/developer.png"
    }
  }
}
```

- 建议在 `RUN_STARTED` 尽早下发，这样思考阶段即可显示头像和名称；同一次运行中后续消息省略 `speaker` 时自动沿用最近一次声明。
- 下一次切换专家时保持同一 `threadId`，使用新的 `runId` / `messageId` 并返回新的 `metadata.speaker`。
- 退出专家模式并恢复[前端默认助手身份](#设置前端默认助手身份与自定义身份头)时，发送 `metadata: { "speaker": null }`（未配置前端默认助手时将隐藏身份头）：

```json ag-ui
{
  "type": "CUSTOM",
  "name": "speaker-selected",
  "value": {},
  "metadata": { "speaker": null }
}
```

## 4. 历史消息保存并返回身份

在 `services/conversations/data-source.ts` 的 `get(id)` 中，把每条助手消息当时的身份放在 `additional_kwargs.metadata.speaker`：

```json
{
  "id": "answer-001",
  "type": "ai",
  "content": "建议先确定接口和数据结构，再实现业务逻辑。",
  "additional_kwargs": {
    "metadata": {
      "speaker": {
        "id": "developer",
        "name": "高级开发工程师",
        "avatarUrl": "https://cdn.example.com/experts/developer.png"
      }
    }
  }
}
```

> 若实时流返回 `MESSAGES_SNAPSHOT`，快照内使用 AG-UI 消息格式，身份放在 `message.metadata.speaker`。

## 5. 在前端读取或自定义身份头 \{#前端取数}

### 用 `useConversation` 读取

```tsx
import { useConversation } from '@za38.03/agent-ui-plugins';

// 在单条消息组件内读取当前发言者
export function MessageSpeakerName() {
  const speaker = useConversation(s => s.message.speaker);
  if (!speaker) return null;
  return <span data-speaker-id={speaker.id}>{speaker.name}</span>;
}

// 在会话内读取所有助手消息的发言者
export function ConversationSpeakerList() {
  const messages = useConversation(s => s.thread.messages);
  return (
    <ul>
      {messages.filter(m => m.role === 'assistant').map(m => (
        <li key={m.id}>{m.speaker?.name}</li>
      ))}
    </ul>
  );
}
```

不需要持续订阅时，也可以在点击回调里通过 `useConversation().getSnapshot().messages` 读取即时快照。

### 设置前端默认助手身份与自定义身份头 \{#设置前端默认助手身份与自定义身份头}

前端默认助手身份在 `src/agent-ui/plugins/conversation-surface/index.tsx` 中通过给 `<Implementation />` 传入 `messageIdentity.fallback` 设置（字段格式与第 1 节相同，`avatarUrl` 可选）：

```tsx
<Implementation
  Adapter={ConversationAdapter}
  rendererSlots={rendererSlots}
  snapshot={snapshot}
  messageIdentity={{
    fallback: {
      id: 'default-assistant',
      name: '默认助手',
      avatarUrl: 'https://cdn.example.com/assistant.png',
    },
  }}
  {...props}
/>
```

`messageIdentity` 支持的配置如下：

| 配置                               | 效果                                                                     |
| -------------------------------- | ---------------------------------------------------------------------- |
| 省略（默认）                           | 仅在消息携带有效 `speaker` 时显示名称与头像；无身份或 `speaker: null` 时不显示身份头（同轮相邻相同身份自动去重） |
| `messageIdentity={{ fallback }}` | 无身份或后端返回 `speaker: null` 时，展示这里配置的前端默认助手身份（仅用于展示，不写入消息数据）              |
| `messageIdentity={false}`        | 关闭身份头                                                                  |
| `messageIdentity={{ render }}`   | 用 `render({ speaker, messageId })` 自定义节点替换整个身份头                        |

详细属性见[会话界面插件](/plugins/conversation-surface.md#显示发言者头像与名称)。
