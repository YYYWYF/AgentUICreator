---
title: "自定义 AG-UI 事件与消息渲染"
description: 4 步将自定义 AG-UI CUSTOM 事件渲染为会话中的业务消息卡片。
---

# 自定义 AG-UI 事件与消息渲染

Agent 返回的 `CUSTOM` 事件可以直接渲染成会话里的自定义卡片。下面以“工单摘要”为例（路径相对于 `src/agent-ui/`）。

> 如果只是给已有图表或工具结果改样式/渲染，直接改薄入口即可，见[定制官方插件](./component-customization#已有结果的渲染定制)。

## 1. 后端返回 CUSTOM 事件

在 AG-UI 事件流中输出：

```jsonl
{"type":"CUSTOM","name":"app.ticket.summary","value":{"ticket_id":"T-1042","title":"无法登录工作台"}}
```

`name` 用于匹配前端渲染器，`value` 直接作为 `data` 传给组件。

## 2. 编写卡片组件并注册渲染器

新建 `plugins/ticket-summary-message/index.tsx`：

```tsx
import { defineDataMessageUI } from '@za38.03/agent-ui-plugins';

export interface TicketSummaryData {
  ticket_id: string;
  title: string;
}

export function TicketSummaryMessage({ data }: { data: TicketSummaryData }) {
  return (
    <section>
      <h3>工单摘要</h3>
      <p>{data.ticket_id}：{data.title}</p>
    </section>
  );
}

export const ticketSummaryUI = defineDataMessageUI<TicketSummaryData>({
  name: 'app.ticket.summary',
  render: TicketSummaryMessage,
});
```

## 3. 添加插件声明与定义

**① `plugins/ticket-summary-message/manifest.json`：**

```json
{
  "id": "ticket-summary-message",
  "name": "Ticket summary message",
  "description": "Displays ticket summaries.",
  "version": "0.0.1",
  "capabilities": ["headless"],
  "data": { "messageUI": true }
}
```

**② `plugins/ticket-summary-message/definition.ts`：**

```ts
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { ticketSummaryUI } from './index';
import manifest from './manifest.json';

const definition: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  dataMessageUIs: [ticketSummaryUI],
  Component: () => null,
};

export default definition;
```

## 4. 启用插件并同步注册表

在 `app-ui.json` 的 `applicationPlugins` 数组中追加：

```json
{ "pluginId": "ticket-summary-message" }
```

然后执行 `/sync` 或 `node scripts/sync-agent-ui.mjs`（见[注册步骤](./create-plugin#4-插件注册与验证)）。让后端下发第 1 步的事件即可看到卡片。

> 需要让其他组件订阅非消息类的实时业务事件时，见 [`usePluginEvents`](/reference/use-plugin-events) 或 [`useAgentAppEvent`](/reference/use-agent-events)。
