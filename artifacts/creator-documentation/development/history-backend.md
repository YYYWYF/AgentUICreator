# 接入历史会话服务

聊天记录由业务后端持久化，前端通过 **`src/agent-ui/services/conversations/data-source.ts`** 读取列表、加载详情并执行删除/重命名/归档。

<figure className="plugin-preview">

![选中右侧历史会话后，左侧显示该会话的消息](/images/agent-ui/history-conversation.jpg)

<figcaption>右侧列表由 list() 加载，点击后由 get(id) 加载对应会话消息。</figcaption>
</figure>

## 方式一：修改生成的 `data-source.ts`

打开 `src/agent-ui/services/conversations/data-source.ts`，按以下两步将默认实现适配为业务后端接口。

### 1. 配置基础地址与鉴权 \{#地址与鉴权配置}

```ts
export const conversationConnection = {
  endpoint: '/api',
  credentials: 'include' as RequestCredentials,
  headers: () => ({
    Authorization: `Bearer ${getToken()}`,
  }),
};
```

`headers` 每次请求都会调用。`<Agent endpoint="..." />` 配的是实时对话地址，历史地址在这里单独设置。

### 2. 按接口修改 `list` / `get` / 管理方法 \{#修改-url参数和响应转换}

建议先适配 `list()` 与 `get(id)` 完成展示验证，再按需调整 `delete`、`rename`、`archive` 与 `unarchive`。

**示例：把详情接口改成 `POST /business/chat/detail` 并映射字段：**

```ts
// 在 createConversationDataSource() 返回的对象中替换 get 方法
async get(id, { signal } = {}) {
  const response = await request('/business/chat/detail', {
    method: 'POST',
    credentials: conversationConnection.credentials,
    headers: { 'Content-Type': 'application/json', ...conversationConnection.headers() },
    signal,
    body: JSON.stringify({ sessionId: id }),
  });
  await assertResponseOk(response);
  const { code, data } = await response.json();
  if (code !== 0) throw new Error('HISTORY_DETAIL_FAILED');

  return {
    id: data.sessionId,
    title: data.name,
    history: {
      format: 'langchain',
      messages: data.records.map(r => ({
        id: r.id,
        type: r.speaker === 'user' ? 'human' : 'ai',
        content: r.text,
      })),
    },
  };
},
```

## 方式二：复用已有的业务函数、Axios 或 SDK \{#使用自己的业务函数}

<span id="使用自己的-axios-或-sdk"></span>

同样在 `data-source.ts` 中导入项目已有客户端，直接替换对应方法（地址与鉴权跟随你的客户端配置）：

```ts
import { api } from '@/services/api';

async list({ cursor, signal } = {}) {
  const { data } = await api.get('/chat/list', { params: { cursor }, signal });
  return {
    conversations: data.items.map(item => ({
      id: item.sessionId,
      title: item.name,
      updatedAt: item.updatedAt,
    })),
    nextCursor: data.nextCursor ?? null,
  };
},

async delete(id, { signal } = {}) {
  await api.delete(`/chat/${encodeURIComponent(id)}`, { signal });
},
```

## 方式三：直接在 `<Agent />` 传入完整数据源

如果已有现成的 `ConversationDataSource` 对象，直接在挂载页面传入即可替换默认数据源：

```tsx
<Agent endpoint="/api/agent" conversationDataSource={businessHistory} />
```

***

## 常见行为调整

- **进页面直接打开指定会话**：传 `<Agent initialThreadId="thread-123" />`（见[打开已有会话](/development/agent-options.md#打开已有会话)）。
- **重命名 / 归档 / 取消归档** <span id="重命名归档与取消归档"></span>：在 `data-source.ts` 对应方法中发请求，失败抛错即可；成功后列表接口应返回最新标题与状态。
- **隐藏不需要的操作按钮**：在 `plugins/conversation-thread-list/index.tsx` 配置：

```tsx
<CanonicalConversationThreadList
  {...props}
  itemProps={{ actions: { rename: false, archive: false, unarchive: false, delete: true } }}
  showArchived={false}
/>
```

- **游标分页**：`list()` 可直接返回数组 `ConversationSummary[]`，或返回 `{ conversations, nextCursor }` 开启“加载更多”（无下一页时 `nextCursor` 为 `null`）。
- **按时间或业务分组**：`list()` 返回 `updatedAt`（ISO 时间）和可选 `group`，在原列表上传入 `groupBy`、`groups` 和可选 `sortCompare`，见[会话列表插件](/plugins/conversation-thread-list.md#example-2)。未传规则时保持原行为，无需修改已有接口。
- **刷新后继续观察长任务（开发中）** <span id="刷新后继续观察长任务开发中"></span>：当前刷新页面仅恢复已保存历史，暂不自动重连未结束任务；同页切换/隐藏时的后台运行见[后台 Thread](/development/multiple-agents.md#观察和控制后台-thread)。

***

## 方法返回格式 \{#数据格式参考}

<span id="方法需要返回什么"></span>

无论哪种接入方式，方法最终都返回下表结构（类型从 `@za38.03/agent-ui-plugins/conversation-service` 导入）：

| 方法                                                                   | 期望返回值                                                                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `list({ cursor?, signal? })`                                         | `[{ id, title, updatedAt?, status?, group? }]` 或 `{ conversations, nextCursor: string \| null }` |
| `get(id, { signal? })`                                               | `{ id, title, history: { format: 'langchain', messages }, agentState? }`                         |
| `delete(id)` / `rename(id, title)` / `archive(id)` / `unarchive(id)` | 成功无返回值，失败抛错                                                                                      |

> 历史消息使用 LangChain 格式：用户为 `type: 'human'`，助手为 `type: 'ai'`。含附件或 `@`/`/` 标签的历史需保留对应结构与原文标记（见[附件历史回显](/development/attachment-upload.md#刷新后的历史回显)、[引用与结构化数据](/development/composer-sources.md#插件提供数据composer-组装请求)）。

## 默认 HTTP 接口报文格式

### 列表：`GET /api/conversations`（分页带 `?cursor=...`）

```json
{
  "returnCode": "SUC0000",
  "errorMsg": null,
  "body": {
    "next_cursor": null,
    "conversations": [
      {
        "thread_id": "thread-123",
        "title": "订单查询",
        "status": "regular",
        "last_message_time": "2026-11-16T08:00:00Z"
      }
    ]
  }
}
```

### 详情：`GET /api/conversations/{id}`

```json
{
  "returnCode": "SUC0000",
  "errorMsg": null,
  "body": {
    "thread_id": "thread-123",
    "max_message_checkpoint": {
      "channel_values": {
        "messages": [
          { "id": "user-1", "type": "human", "content": "订单到了吗？" },
          { "id": "answer-1", "type": "ai", "content": "订单正在配送。" }
        ]
      }
    }
  }
}
```

### 默认管理接口

| 方法                  | 请求                                       | 请求体                  |
| ------------------- | ---------------------------------------- | -------------------- |
| `delete(id)`        | `DELETE /api/conversations/{id}`         | 无                    |
| `rename(id, title)` | `PATCH /api/conversations/{id}`          | `{ "title": "新名称" }` |
| `archive(id)`       | `POST /api/conversations/{id}/archive`   | 无                    |
| `unarchive(id)`     | `POST /api/conversations/{id}/unarchive` | 无                    |
