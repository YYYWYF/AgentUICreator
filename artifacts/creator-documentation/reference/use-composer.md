# `useComposer`

`useComposer` 用于在输入框及其子插槽插件（如 `@` 提及、`/` 快捷命令、技能选择、业务草稿按钮）中读写草稿文本、附件、引用和结构化 `pluginData`，或触发发送与取消。

## 导入与签名

```ts
import {
  useComposer,
  type ComposerController,
  type ComposerState,
  type ComposerData,
  type ComposerDataOptions,
} from '@za38.03/agent-ui-plugins';

// 无 selector：返回控制器，适合在事件回调里读写草稿与操作发送
function useComposer(name?: string): ComposerController;

// 传 selector：精确订阅目标状态字段（Object.is 比较）
function useComposer<T>(selector: (state: ComposerState) => T, name?: string): T;
```

可选参数 `name` 用于在同一插件内组合多个子组件（或在插件 Provider 外使用时）隔离各自的 `pluginData` 命名空间。

## 最小示例

```tsx
import { useComposer } from '@za38.03/agent-ui-plugins';

export function FillTemplateButton() {
  const composer = useComposer();
  const disabled = useComposer(s => s.disabled || s.isRunning);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => composer.setText('请帮我起草一份信用卡分期说明话术')}
    >
      填入话术模板
    </button>
  );
}
```

## 返回值：`ComposerController` 与 `ComposerState`

| 字段 / 方法                                            | 类型                                                                                                 | 说明                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `text` / `setText(text, options?)`                 | `string` / `(text: string, options?: AgentComposerSetTextOptions) => void`                         | 读取或设置当前草稿；可选 `origin` 指定原生文本变更来源。              |
| `send()` / `cancel()`                              | `() => void`                                                                                       | 提交当前草稿发送消息（自动受审批/运行守卫保护）；取消正在进行的生成。            |
| `canSend` / `canCancel`                            | `boolean`                                                                                          | 当前是否允许发送或取消。                                   |
| `isRunning` / `disabled` / `awaitingReply`         | `boolean`                                                                                          | 会话是否运行中、输入是否禁用、是否等待审批回复。                       |
| `attachments`                                      | `readonly ComposerAttachment[]`                                                                    | 当前待发送的附件列表。                                    |
| `addAttachment(input)` / `removeAttachment(id)`    | `(input: File \| AgentComposerAttachmentInput) => Promise<void>` / `(id: string) => Promise<void>` | 添加本地文件或已构造的附件（如上传后的 URL），或移除待发送附件。不会自动发送。      |
| `clearAttachments()`                               | `() => Promise<void>`                                                                              | 清空当前草稿附件。                                      |
| `reset()`                                          | `() => Promise<void>`                                                                              | 清空草稿正文、附件、引用、运行配置及所有插件草稿数据；保留历史和共享 state。      |
| `setRunConfig(config)`                             | 运行配置对象                                                                                             | 设置本次发送配置，保留已收集的插件草稿数据。                         |
| `startDictation()` / `stopDictation()`             | `() => void`                                                                                       | 启停当前 Agent 配置的听写适配器。                           |
| `quote` / `setQuote(quote)`                        | 当前引用对象 / 设置函数                                                                                      | 读写输入框中的消息引用。                                   |
| `data` / `setData(data, options?)` / `clearData()` | `Readonly<Record<string, ComposerData>>`                                                           | 读写当前插件挂载到本次发送的结构化数据，随 `requestAdapter` 一并送给后端。 |
| `getSnapshot()` / `subscribe(listener)`            | 快照读取 / 订阅函数                                                                                        | 命令式获取 `ComposerState` 与监听变更。                   |

## 高频实战用法

宿主页面通过 [`useAgent().composer`](/reference/use-agent.md#修改共享-state-与输入框) 控制对应 Agent 的同一份草稿。插件内部用 `useComposer` 可直接获得自身会话与插件数据命名空间；保留的控制器始终指向创建它的会话。多个 Agent 时，宿主先选择对应 Agent，再操作它的 `composer`。

### 1. 用自研表单完全替换官方输入框

```tsx
import { useComposer } from '@za38.03/agent-ui-plugins';

export function CustomComposerForm() {
  const composer = useComposer();
  const text = useComposer(s => s.text);
  const isRunning = useComposer(s => s.isRunning);
  const canSend = useComposer(s => s.canSend);

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        if (canSend) composer.send();
      }}
    >
      <textarea value={text} onChange={e => composer.setText(e.target.value)} rows={3} />
      {isRunning ? (
        <button type="button" onClick={() => composer.cancel()}>停止</button>
      ) : (
        <button type="submit" disabled={!canSend}>发送</button>
      )}
    </form>
  );
}
```

### 2. 向本次请求附带结构化业务对象（如选中的客户或工单）

```tsx
import { useComposer } from '@za38.03/agent-ui-plugins';

export function AttachTicketContext({ ticketId }: { ticketId: string }) {
  const composer = useComposer('ticket-picker');

  return (
    <button
      type="button"
      onClick={() => composer.setData({ ticketId, source: 'workbench' })}
    >
      关联工单 {ticketId}
    </button>
  );
}
```

配合 `plugins/composer/index.tsx` 中的 `requestAdapter`，可以把 `pluginData` 映射到 AG-UI `RunAgentInput` 的任意字段。

## 相关链接

- [消息输入插件（composer）](/plugins/composer.md) · [提及搜索与快捷命令](/development/composer-sources.md)
- [手动启用与替换官方插件](/development/enable-and-replace-plugins.md#原地替换官方插件)
- [`useConversation`](/reference/use-conversation.md) · [`usePluginActions`](/reference/use-plugin-actions.md)
