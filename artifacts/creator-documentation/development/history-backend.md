# 接入历史会话服务

接入历史会话后，界面可展示历史列表、点击回看聊天记录，并支持删除、重命名与归档。编辑 **`src/agent-ui/services/conversations/data-source.ts`** 对接业务接口，或通过 **`<Agent conversationDataSource={...} />`** 按实例传入数据源即可；聊天记录由后端在对话时保存，前端只负责读取与管理。

<figure className="plugin-preview">

![选中右侧历史会话后，左侧显示该会话的消息](/images/agent-ui/history-conversation.jpg)

<figcaption>右侧列表由 list() 加载，点击后由 get(id) 加载对应会话消息。</figcaption>
</figure>

## 1. 数据格式 \{#数据格式参考}

<span id="方法需要返回什么"></span>

数据源实现 3 个必选方法（`list` / `get` / `delete`）和 4 个可选方法（`rename` / `archive` / `unarchive` / `stream`），TypeScript 类型可从 `@za38.03/agent-ui-plugins/conversation-service` 导入。

**`list({ cursor?, signal? })` 返回格式**（不分页时可直接返回 `conversations` 数组；分页时最后一页 `nextCursor` 返回 `null`）：

```json
{
  "conversations": [
    {
      "id": "thread-123",
      "title": "订单查询",
      "updatedAt": "2026-11-16T08:00:00Z",
      "status": "regular"
    }
  ],
  "nextCursor": null
}
```

- `id`、`title` 必填且不可为空白；`updatedAt`（ISO 时间，用于默认按天分组）、`status`（`'regular' | 'archived'`）、`group`（业务分组标识）、`disabled`（禁止选中）均可选。

**`get(id, { signal? })` 返回格式**（消息采用 LangChain 格式）：

```json
{
  "id": "thread-123",
  "title": "订单查询",
  "history": {
    "format": "langchain",
    "messages": [
      { "id": "user-1", "type": "human", "content": "订单到了吗？" },
      { "id": "ai-1", "type": "ai", "content": "<think>查询物流中</think>订单正在配送。" }
    ]
  }
}
```

- 助手正文开头的 `<think>...</think>` 会自动拆成推理块；工具调用通过 `tool_calls` + `type: "tool"` 消息恢复；含附件或 `@`/`/` 标签的历史见[附件历史回显](/development/attachment-upload.md#刷新后的历史回显)和[引用与结构化数据](/development/composer-sources.md#插件提供数据composer-组装请求)。
- A2UI 表单通过 `tool` 消息的 `artifact.a2ui` 恢复卡片和已提交的字段值，见[在历史会话中回显已提交的表单](/development/a2ui.md#历史会话回显)。
- 可选返回 `agentState` 字段，切入该会话时同步恢复 AG-UI 状态快照。
- 支持续流时，`get()` 还要返回运行状态 `status`。只有 `"running"` 会触发 [`stream()`](#续流)。

**管理方法**：`delete(id, { signal? })` 必选，`rename(id, title, { signal? })`、`archive(id, { signal? })`、`unarchive(id, { signal? })` 可选——成功不返回值，失败直接抛错。

## 2. 接入业务接口 \{#使用自己的业务函数}

<span id="使用自己的-axios-或-sdk"></span>

复用项目已有的 Axios、SDK 或业务 API 时，在 `data-source.ts` 的 `createConversationDataSource()` 中直接调用，并把返回值转换成上面的格式。例如，将工厂方法改为：

```ts
// src/agent-ui/services/conversations/data-source.ts
// 保留本文件的 conversationConnection 和 ConversationDataSourceDependencies 声明。
import type { ConversationDataSource } from '@za38.03/agent-ui-plugins/conversation-service';
import { api } from '@/services/api';

interface HistoryListResponse {
  items: { sessionId: string; name: string; updatedAt: string }[];
  nextCursor?: string | null;
}
interface HistoryDetailResponse {
  sessionId: string;
  name: string;
  records: { id: string; speaker: 'user' | 'assistant'; text: string }[];
}

export function createConversationDataSource({
  endpoint,
}: ConversationDataSourceDependencies): ConversationDataSource {
  return {
    async list({ cursor, signal } = {}) {
      const { data } = await api.get<HistoryListResponse>('/chat/list', {
        baseURL: endpoint, params: { cursor }, signal,
      });
      return {
        conversations: data.items.map(item => ({
          id: item.sessionId,
          title: item.name,
          updatedAt: item.updatedAt,
        })),
        nextCursor: data.nextCursor ?? null,
      };
    },

    async get(id, { signal } = {}) {
      const { data } = await api.post<HistoryDetailResponse>(
        '/chat/detail', { sessionId: id }, { baseURL: endpoint, signal },
      );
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

    async delete(id, { signal } = {}) {
      await api.delete(`/chat/${encodeURIComponent(id)}`, { baseURL: endpoint, signal });
    },
  };
}
```

```tsx
// 全局共用默认数据源（需在下一节配置 conversationConnection.endpoint）
<Agent endpoint="/api/agent" />

// 按实例指定不同历史源（如多个助手分别对接不同地址）
const researchHistory = createConversationDataSource({ endpoint: '/api/research' });
<Agent endpoint="/api/research/agent" conversationDataSource={researchHistory} />
```

- 未传 `conversationDataSource` 时，项目自动调用工厂并使用下一节配置的 `conversationConnection.endpoint`（未配置时使用空数据源）。
- 传入 `conversationDataSource` 会直接覆盖当前 `<Agent />` 的默认数据源；Vue / HTML 工程见[服务适配位置](/development/service-integration.md#vue--html-服务适配位置)。
- 默认 fetch 实现使用工厂收到的 `fetch` 传输，保留开发预览代理。改用自己的 Axios / SDK 时，也需要接入项目的预览传输或配置对应的开发代理，并继续传递 `signal`。

## 3. 配置默认数据源 \{#地址与鉴权配置}

如果后端直接按文末默认 HTTP 协议实现，只需在 `src/agent-ui/services/conversations/data-source.ts` 中配置地址与鉴权：

```ts
export const conversationConnection: {
  endpoint?: string;
  credentials: RequestCredentials;
  headers: () => HeadersInit;
} = {
  endpoint: '/api',
  credentials: 'include',
  headers: () => ({
    Authorization: `Bearer ${getToken()}`,
  }),
};
```

- `headers` 每次请求都会调用，适合读取会刷新的 Token。
- `endpoint` 为历史服务基础地址（与 `<Agent endpoint />` 的实时对话地址独立），默认为 `undefined`——未配置时会静默使用空数据源，列表始终为空。
- <span id="修改-url参数和响应转换"></span>如需在 `data-source.ts` 中改写单个接口的 URL、参数或业务码，直接修改 `createConversationDataSource()` 中对应方法即可；追加请求头请用 `new Headers(conversationConnection.headers())`。

## 4. 列表配置与常用选项

在 `src/agent-ui/plugins/conversation-thread-list/index.tsx` 中给列表组件传入 `options`（工作台模板中为 `<Implementation>`，悬浮/嵌入式模板中为 `<CanonicalConversationThreadList>`，保留原有属性并写在 `{...props}` 之后）：

```tsx
<Implementation
  {...props}
  options={{
    rename: false,           // 隐藏后端未实现的操作菜单
    archive: { list: true }, // 显示已归档区域（默认隐藏）
  }}
/>
```

- **进页打开指定会话**：传 `<Agent initialThreadId="thread-123" />`（仅首次挂载生效，见[打开已有会话](/development/agent-options.md#打开已有会话)）。
- **分组与滚动分页**：传 `groupBy` / `groups` 自定义分组（见[会话列表插件](/plugins/conversation-thread-list.md#example-2)），传 `loadMoreMode="scroll"` 开启触底自动加载。

<span id="刷新后继续观察长任务开发中"></span>

## 5. 刷新后继续接收回答 \{#续流}

开启 `<Agent syncThreadToUrl />`（或[由业务指定会话 ID](/development/agent-options.md#打开已有会话)）后，刷新页面会回到同一会话。当 `get()` 返回 `status: "running"` 且数据源实现了 `stream()` 时，框架会在加载历史后自动调用一次 `stream(threadId, { signal })`；否则仅展示历史。

**前端接入**（`src/agent-ui/services/conversations/data-source.ts`）：

1. **`get()` 映射运行状态**：把详情运行状态映射到 `status`（新项目模板读 `body.status`；列表的 `regular` / `archived` 仅表示归档状态）。
2. **实现 `stream()`**：直接返回 `text/event-stream` 原始 `Response`（框架负责解析 AG-UI），保留项目的 `request`、鉴权与 `signal`：

```ts
async stream(threadId, { signal }) {
  const headers = new Headers(conversationConnection.headers());
  headers.set('Accept', 'text/event-stream');
  headers.set('Content-Type', 'application/json');
  return request(`${baseUrl}/stream`, {
    method: 'POST',
    headers,
    credentials: conversationConnection.credentials,
    body: JSON.stringify({ threadId }),
    signal,
  });
}
```

- 默认请求历史服务的 `POST /stream`（仅传 `{ threadId }`）；若后端约定普通发送地址（`<Agent endpoint={...} />`）只传 `threadId` 即为重新订阅，直接改用该地址即可。
- 续流失败保留已加载历史，不自动重发；取消订阅仅中止前端读取，后端是否停止任务由服务端约定。

**后端约定**：

| 环节   | 要求                                                 |
| ---- | -------------------------------------------------- |
| 任务保持 | 页面断开后继续运行；续流请求**不要重新执行 Agent**                     |
| 历史详情 | 包含此前完整对话 + 本轮用户提问，并返回运行中状态                         |
| 续流接口 | 从 `RUN_STARTED` 完整重放本轮助手回答，再衔接实时事件至结束（已结束则回放到结束事件） |

> 已有项目升级包后不会覆盖原有业务文件，需要续流时请自行补上 `get()` 的 `status` 映射与 `stream()`。

***

## 默认 HTTP 接口参考

使用第 3 节的默认数据源时，前端按以下约定请求后端：

**列表**：`GET {endpoint}/conversations`（分页时带 `?cursor=...`）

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

**详情**：`GET {endpoint}/conversations/{id}`

```json
{
  "returnCode": "SUC0000",
  "errorMsg": null,
  "body": {
    "thread_id": "thread-123",
    "title": "订单查询",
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

**续流**使用 `POST {endpoint}/stream`，请求体为 `{ "threadId": "thread-123" }`。当详情返回 `body.status: "running"` 时，历史消息应截至本轮用户提问。续流接口返回[本轮完整的 AG-UI SSE 事件](#续流)。

<span id="重命名归档与取消归档"></span>

**管理接口**：

| 方法                  | 请求                                             | 请求体                  |
| ------------------- | ---------------------------------------------- | -------------------- |
| `delete(id)`        | `DELETE {endpoint}/conversations/{id}`         | 无                    |
| `rename(id, title)` | `PATCH {endpoint}/conversations/{id}`          | `{ "title": "新名称" }` |
| `archive(id)`       | `POST {endpoint}/conversations/{id}/archive`   | 无                    |
| `unarchive(id)`     | `POST {endpoint}/conversations/{id}/unarchive` | 无                    |

> 默认模板的管理方法仅校验 HTTP 2xx，不解析 `returnCode`。若接口以“HTTP 200 + 业务失败码”报错，请在对应方法中自行解析并抛错；操作成功后列表接口应返回最新标题与状态。
