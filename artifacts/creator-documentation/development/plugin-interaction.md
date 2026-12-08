# 插件联动与取数

本页汇总插件内部的常用取数、联动与通知方式。

## 1. 常用能力入口 \{#按需求找入口}

| 场景                                    | 推荐入口                                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 读取当前会话、消息与内容块状态，或读取共享 `state`、运行与审批状态 | [`useConversation`](/reference/use-conversation.md) / [`useAgentRuntime`](/reference/use-agent-runtime.md) |
| 对单条消息执行编辑、重新生成、切分支、评价，或订阅前端运行时事件      | [`useConversation` / `useConversationEvent`](/reference/use-conversation.md)                               |
| 向输入框写入文本、引用或附件                        | [`useComposer`](/plugins/composer.md#hook)：`setText()`、`setQuote()`、`addAttachment(file)`                  |
| 多个插件共同向本次请求附带参数                       | 各自调用 `useComposer().setData()`，由 Composer 的 `requestAdapter` 统一映射                                          |
| 向 `/` 菜单动态注册命令                        | [命令注册器](/plugins/conversation-command-source.md#服务)：`register(command)`                                    |
| 从卡片打开右侧多内容侧栏                          | [工作台侧栏服务](/plugins/workbench-panel.md#服务方法与状态)：`open(id)`                                                  |
| 读取历史消息而不切换当前会话                        | 见下文[独立读取历史](#读取历史不切换聊天)                                                                                    |
| 在对话流中展示临时前端提示                         | 见下文[显示临时通知](#临时通知)                                                                                         |

## 2. 从官方结果卡片取数

不想重复请求接口时，直接在 `src/agent-ui/plugins/<插件ID>/index.tsx` 传入对应回调即可拿到结构化数据：

| 插件                                                   | 取数回调                                                | 可拿到的数据        |
| ---------------------------------------------------- | --------------------------------------------------- | ------------- |
| [图表](/plugins/chart-message.md#取数与联动)                | `renderChart(data)`、`renderItem(item, index, data)` | 标题与数值项        |
| [生成文件](/plugins/generated-file-message.md#取数与联动)     | `renderFile(file, tool)`                            | 文件名、类型、下载地址   |
| [网页搜索](/plugins/web-search.md#取数与联动)                 | `renderSearch(view, tool)`                          | 查询词、搜索结果列表、状态 |
| [检索片段](/plugins/retrieval-chunks.md#取数与联动)           | `renderRetrieval(view, tool)`                       | 查询词、片段、来源与相关度 |
| [引用来源](/plugins/source-citations-message.md#取数与联动)   | `renderSource(...)`、`renderSources(...)`            | URL / 文档来源列表  |
| [上下文检索](/plugins/context-retrieval-message.md#取数与联动) | `renderContent(data, defaultContent)`               | 来源与片段         |
| [计划](/plugins/agent-plan-message.md#取数与联动)           | `renderPlan(plan)`                                  | 标题、步骤与当前步骤    |
| [状态](/plugins/agent-status-message.md#取数与联动)         | `renderStatus(view, tool)`                          | 状态、说明与耗时      |
| [任务进度](/plugins/job-progress-message.md#取数与联动)       | `renderProgress(progress, tool)`                    | 阶段、进度、结果与操作   |

## 3. 插件之间共享选择或联动侧栏 \{#插件之间共享选择或结果}

例如“点击卡片选中工单 → 打开右侧详情侧栏 → 详情插件自动读取同一工单”：

1. 先按[自定义服务示例](/development/create-plugin.md#5-向其他插件提供方法)注册共享服务 `tickets.selection`。
2. 在调用方插件的 `definition.ts` 中声明 `inject: ['tickets.selection', 'agent-ui.workbench-panel']`，然后点击时同时更新选择并打开侧栏：

```tsx
import { usePluginService } from '@za38.03/agent-ui-plugins';
import { WORKBENCH_PANEL_SERVICE, type WorkbenchPanelService } from '@za38.03/agent-ui-plugins/workbench-panel';
import type { TicketSelectionService } from '../../services/ticket-selection';

export function OpenTicketButton({ ticketId }: { ticketId: string }) {
  const tickets = usePluginService<TicketSelectionService>('tickets.selection');
  const panel = usePluginService<WorkbenchPanelService>(WORKBENCH_PANEL_SERVICE);

  return (
    <button
      type="button"
      onClick={() => {
        tickets?.select(ticketId);
        panel?.open('ticket-detail');
      }}
    >
      查看详情
    </button>
  );
}
```

## 4. 读取指定历史会话（不切换当前聊天） \{#读取历史不切换聊天}

在插件 `definition.ts` 声明 `inject: ['agent-ui.conversations']`，调用 `loadConversation(threadId)` 即可独立拉取历史消息：

```tsx
import { usePluginService } from '@za38.03/agent-ui-plugins';
import {
  AGENT_UI_CONVERSATION_SERVICE,
  projectConversationDetail,
  type ConversationService,
} from '@za38.03/agent-ui-plugins/conversation-service';

export function useReadConversationMessages() {
  const service = usePluginService<ConversationService>(AGENT_UI_CONVERSATION_SERVICE);
  return async (threadId: string) => {
    if (!service) throw new Error('CONVERSATION_SERVICE_UNAVAILABLE');
    const detail = await service.loadConversation(threadId);
    return projectConversationDetail(detail);
  };
}
```

## 5. 在对话中显示临时业务提示 \{#临时通知}

通过 `useTransientMessages()` 在当前会话流中展示临时前端提示（不会发送给 Agent，不持久化到历史记录，刷新后清除）：

```tsx
import { useTransientMessages } from '@za38.03/agent-ui-plugins';

export function SaveButton({ onSave }: { onSave: () => Promise<void> }) {
  const { addMessage } = useTransientMessages();

  async function handleClick() {
    try {
      await onSave();
      addMessage({ role: 'system', text: '已保存到工单系统' });
    } catch {
      addMessage({ role: 'system', type: 'error', text: '保存失败，请重试' });
    }
  }

  return <button type="button" onClick={() => void handleClick()}>保存</button>;
}
```

`role` 支持 `'system'`（居中提示）、`'assistant'` 或 `'user'`。
