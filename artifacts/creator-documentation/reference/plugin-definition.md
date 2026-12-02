# `UIPluginDefinition` 与插槽契约

编写或深度扩展插件时，在 `src/agent-ui/plugins/<id>/definition.ts` 中导出符合 `UIPluginDefinition` 的定义对象，并在组件内通过 `renderSlot` / `renderScopedSlot` 组合子插件。

## 导入与签名

```ts
import {
  parseUIPluginManifest,
  type UIPluginDefinition,
  type UIPluginComponentProps,
  type UIPluginSetupContext,
} from '@za38.03/agent-ui-plugins/contracts';
import {
  defineDataMessageUI,
  createConversationToolkit,
  usePluginRenderScope,
} from '@za38.03/agent-ui-plugins';
```

## `UIPluginDefinition` 字段 \{#插件定义}

| 字段               | 类型                                                        | 说明                                                                           |
| ---------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `manifest`       | `UIPluginManifest`                                        | 必填，声明 `id`、`name`、`description`、`version`、`capabilities` 与 `slots.children`。 |
| `Component`      | `ComponentType<UIPluginComponentProps>`                   | 必填，插件渲染组件；仅注册消息或服务的后台插件返回 `null`（`Component: () => null`）。                   |
| `setup`          | `(context: UIPluginSetupContext) => void \| (() => void)` | 可选，**同步**生命周期；实例启用期间注册服务或订阅事件，同步返回清理函数。                                      |
| `provides`       | `readonly string[]`                                       | 声明该实例提供的命名服务列表（需使用字面量数组/常量）。                                                 |
| `inject`         | `readonly string[]`                                       | 声明必需依赖的服务；缺失时实例无法启用。                                                         |
| `optionalInject` | `readonly string[]`                                       | 声明可选依赖的服务；缺失时不阻塞启用。                                                          |
| `toolkit`        | `ConversationToolkit`                                     | 为后端具名工具注册自定义卡片 UI（只负责展示，不替后端执行）。                                             |
| `dataMessageUIs` | `readonly DataMessageUIDefinition<never>[]`               | 为 AG-UI `CUSTOM` 具名数据消息注册消息卡片渲染器。                                            |
| `RailAction`     | `ComponentType<UIPluginComponentProps>`                   | 可选，提供侧栏收起态快捷按钮。                                                              |

### `setup(context)` 成员 \{#setup-上下文}

| 成员                    | 用途                                                                  |
| --------------------- | ------------------------------------------------------------------- |
| `context.instance`    | 当前实例的 `{ id, pluginId, enabled, mount }`。                           |
| `context.application` | 多助手模式下的 `{ agentId }`（可选）。                                          |
| `context.actions`     | `sendMessage`、`abortRun`、`startNewConversation`、`resumeInterrupts`。 |
| `context.services`    | `provide(name, value)`（返回注销函数）与 `get(name)`。                        |
| `context.events`      | `subscribe(name, listener)`（返回取消订阅函数）。                              |

## `renderSlot` 与 `renderScopedSlot` \{#组件与子插槽}

由运行时通过 `UIPluginComponentProps` 注入组件，用于承载在 `manifest.json` 中声明的子插槽：

| 方法                                         | 参数                                                                          | 用途                                       |
| ------------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------- |
| `renderSlot(name, fallback?, options?)`    | 插槽名、可选备用内容、`{ layout?: 'stack' \| 'inline', sizing?: 'content' \| 'fill' }` | 渲染普通内容插槽（`mode: "content"`，默认）。          |
| `renderScopedSlot(name, scope, fallback?)` | 插槽名、`{ kind: string; value: unknown }`、可选备用内容                               | 渲染按消息/工具作用域驱动的渲染器插槽（`mode: "renderer"`）。 |

```tsx
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';

export function TicketCard({ renderSlot }: UIPluginComponentProps) {
  return <section>{renderSlot('actions', null, { layout: 'inline' })}</section>;
}
```

渲染器子插件内通过 `usePluginRenderScope<T>()` 读取父容器传入的 `{ kind, value }`。

## `dataMessageUIs` 与 `toolkit` \{#消息与工具结果展示}

### 注册自定义数据消息卡片

```tsx
// plugins/ticket-chart/index.tsx
import { CanonicalChartMessage, defineDataMessageUI } from '@za38.03/agent-ui-plugins';

export const ticketChartUI = defineDataMessageUI<unknown>({
  name: 'ticket_chart',
  render: props => <CanonicalChartMessage {...props} />,
});
```

```ts
// plugins/ticket-chart/definition.ts
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ticketChartUI } from './index';
import manifest from './manifest.json';

export default {
  manifest: parseUIPluginManifest(manifest),
  dataMessageUIs: [ticketChartUI],
  Component: () => null,
} satisfies UIPluginDefinition;
```

### 注册具名后端工具展示卡片

```tsx
import { createConversationToolkit, ConversationToolResult } from '@za38.03/agent-ui-plugins';

export const ticketToolkit = createConversationToolkit({
  lookup_ticket: {
    type: 'backend',
    display: 'standalone',
    render: props => <ConversationToolResult {...props} />,
  },
});
```

## 相关链接

- [插槽与能力地图](/reference/slot-map.md) · [创建自定义插件](/development/create-plugin.md)
- [自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events.md) · [自定义工具卡片与前端工具](/development/frontend-tools.md)
- [`usePluginService`](/reference/use-plugin-service.md) · [`usePluginActions`](/reference/use-plugin-actions.md)
