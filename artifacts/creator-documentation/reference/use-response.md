# `useResponse`

`useResponse` 用于 `response-footer` 及其子操作插件（如复制、导出、评价、自定义业务入库按钮），读取当前**整次完整回答**（可能跨越多条 assistant 消息与工具调用）的合并文本、运行状态和分支操作。

## 导入与签名

```ts
import {
  useResponse,
  type ConversationResponseRuntime,
  type ConversationResponseSnapshot,
  type ConversationTurnGroup,
} from '@za38.03/agent-ui-plugins';

// 无参数：返回操作句柄，不自动订阅状态更新
function useResponse(): ConversationResponseRuntime;

// 传 selector：精确订阅返回值（Object.is 比较）
function useResponse<T>(selector: (snapshot: ConversationResponseSnapshot) => T): T;
```

## 最小示例

```tsx
import { useResponse } from '@za38.03/agent-ui-plugins';

export function SaveAnswerButton({ onSave }: { onSave: (text: string) => void }) {
  const text = useResponse(s => s.text);
  const isRunning = useResponse(s => s.isRunning);

  return (
    <button type="button" disabled={isRunning || !text} onClick={() => onSave(text)}>
      采纳到工单回复
    </button>
  );
}
```

## 返回值

### `ConversationResponseRuntime`（无参数模式）

| 方法                         | 签名                                     | 说明                |
| -------------------------- | -------------------------------------- | ----------------- |
| `getSnapshot()`            | `() => ConversationResponseSnapshot`   | 读取当前整次回答的快照。      |
| `subscribe(listener)`      | `(listener: () => void) => () => void` | 订阅回答文本、运行状态或分支变化。 |
| `reload()`                 | `() => void`                           | 重新生成当前这一轮完整回答。    |
| `switchToPreviousBranch()` | `() => void`                           | 切换到上一条重新生成分支。     |
| `switchToNextBranch()`     | `() => void`                           | 切换到下一条重新生成分支。     |

### `ConversationResponseSnapshot`（selector 参数）

| 字段                             | 类型                      | 说明                                                                                                              |
| ------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `text`                         | `string`                | 当前整次回答的合并纯文本内容。                                                                                                 |
| `isRunning`                    | `boolean`               | 该轮回答是否仍在生成中。                                                                                                    |
| `canReload`                    | `boolean`               | 当前是否允许重新生成。                                                                                                     |
| `canSwitchBranch`              | `boolean`               | 是否存在多个可切换分支。                                                                                                    |
| `branchNumber` / `branchCount` | `number`                | 当前分支序号（从 1 开始）与总分支数。                                                                                            |
| `group`                        | `ConversationTurnGroup` | 本轮消息分组元信息（`turnId`、`requestMessageId`、`assistantMessageIds`、`headAssistantMessageId`、`tailAssistantMessageId`）。 |

## 高频实战用法

### 1. 自定义“重新生成”按钮（带分支计数）

```tsx
import { useResponse } from '@za38.03/agent-ui-plugins';

export function CustomReloadControl() {
  const response = useResponse();
  const canReload = useResponse(s => s.canReload);
  const branchNumber = useResponse(s => s.branchNumber);
  const branchCount = useResponse(s => s.branchCount);

  return (
    <div>
      <button type="button" disabled={!canReload} onClick={() => response.reload()}>
        换一个回答
      </button>
      {branchCount > 1 && (
        <span>
          <button type="button" onClick={() => response.switchToPreviousBranch()}>上一版</button>
          {branchNumber} / {branchCount}
          <button type="button" onClick={() => response.switchToNextBranch()}>下一版</button>
        </span>
      )}
    </div>
  );
}
```

### 2. 上报本轮回答的 `tailAssistantMessageId` 到业务评价接口

```tsx
import { useResponse } from '@za38.03/agent-ui-plugins';

export function FeedbackTrigger() {
  const response = useResponse();

  async function reportUseful() {
    const { group, text } = response.getSnapshot();
    await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messageId: group.tailAssistantMessageId,
        turnId: group.turnId,
        content: text,
      }),
    });
  }

  return <button type="button" onClick={() => void reportUseful()}>有用</button>;
}
```

## 相关链接

- [回复操作栏（response-footer）](/plugins/response-footer.md) · [回复评价服务](/development/feedback-service.md)
- [`useConversation`](/reference/use-conversation.md)
