# `usePluginActions` / `usePluginInstance`

`usePluginActions` 为任意插件提供统一的会话操作（发消息、停止运行、新建会话、提交审批），无需直接接触底层 Runtime。`usePluginInstance` 返回当前渲染实例的 `id`、`pluginId` 与挂载插槽信息。

## 导入与签名

```ts
import {
  usePluginActions,
  usePluginInstance,
  type UIPluginActions,
  type AppUIRuntimePluginInstance,
} from '@za38.03/agent-ui-plugins';

function usePluginActions(): UIPluginActions;
function usePluginInstance(): AppUIRuntimePluginInstance;
```

## 最小示例

```tsx
import { usePluginActions } from '@za38.03/agent-ui-plugins';

export function QuickPromptChip({ prompt }: { prompt: string }) {
  const { sendMessage } = usePluginActions();

  return (
    <button type="button" onClick={() => void sendMessage(prompt)}>
      {prompt}
    </button>
  );
}
```

## 返回值

### `UIPluginActions`（`usePluginActions()`）

| 方法                             | 签名                                                                                 | 说明                                             |
| ------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| `sendMessage(input, options?)` | `(input: string \| AgentUserInput, options?: AgentUISendOptions) => Promise<void>` | 向当前会话发送文本或媒体 URL，支持按次指定 `{ endpoint?, ctx? }`。 |
| `abortRun()`                   | `() => void`                                                                       | 请求停止当前流式生成。                                    |
| `startNewConversation()`       | `() => Promise<void>`                                                              | 创建并切换到新会话。                                     |
| `resumeInterrupts(responses)`  | `(responses: AgentInterruptResponse[]) => Promise<void>`                           | 提交用户审批或补充信息结果，恢复中断的运行。                         |

### `AppUIRuntimePluginInstance`（`usePluginInstance()`）

| 字段         | 类型                                                | 说明                                            |
| ---------- | ------------------------------------------------- | --------------------------------------------- |
| `id`       | `string`                                          | `app-ui.json` 中配置的插件实例唯一 ID。                  |
| `pluginId` | `string`                                          | 插件类型 ID（如 `'composer'`、`'custom-quick-ask'`）。 |
| `enabled`  | `boolean`                                         | 该实例当前是否处于启用状态。                                |
| `mount`    | `{ slotId: string; order?: number } \| undefined` | 挂载的目标插槽与排序序号。                                 |

## 高频实战用法

### 1. 发送带按次工作流 URL 与业务 `ctx` 的快捷按钮

```tsx
import { usePluginActions } from '@za38.03/agent-ui-plugins';

export function RiskCheckAction({ customerId }: { customerId: string }) {
  const { sendMessage } = usePluginActions();

  return (
    <button
      type="button"
      onClick={() =>
        void sendMessage('执行客户风险快检', {
          endpoint: '/api/workflows/risk-check',
          ctx: { customerId },
        })
      }
    >
      风险快检
    </button>
  );
}
```

### 2. 按实例 ID 隔离同一插件的多个挂载副本

当同一插件在 `app-ui.json` 中被挂载到多个不同区域时，用 `usePluginInstance().id` 区分埋点或配置：

```tsx
import { usePluginInstance } from '@za38.03/agent-ui-plugins';

export function TrackedActionButton() {
  const { id, pluginId } = usePluginInstance();
  return <button type="button" data-plugin-id={pluginId} data-instance-id={id}>快捷操作</button>;
}
```

## 相关链接

- [手动启用与替换官方插件](/development/enable-and-replace-plugins.md) · [创建自定义插件](/development/create-plugin.md)
- [`useAgent`](/reference/use-agent.md)（业务页面对应 Hook） · [`usePluginService`](/reference/use-plugin-service.md)
