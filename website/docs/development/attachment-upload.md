---
title: "附件上传服务"
---

# 附件上传服务

新建项目的 `src/AgentMount.tsx` 默认接受所有文件类型，使用 `Number.MAX_SAFE_INTEGER` 放开前端单文件大小限制。附件以 Base64 随消息发送，浏览器内存和服务端请求大小限制仍然适用。

要限制类型或大小，在 `<Agent attachments={...} />` 中设置 `accept` 和 `maxSizeBytes`。省略 `maxSizeBytes` 时，Runtime 默认每个文件最多 20 MiB。

<figure className="plugin-preview">

![草稿中的文件附件、移除入口和正文](/images/plugins/add-attachment-action.jpg)

<figcaption>选择文件后在输入区预览，点击发送时才执行上传。</figcaption>
</figure>

> 如果业务系统已经有文件 URL，无需上传，直接通过 `sendMessage()` 发送即可（见[发送已有附件 URL](/reference/use-agent#发送已有附件-url)）。

## 方式一：配置上传地址

```tsx
import { Agent } from './agent-ui';

export function AssistantPage() {
  return (
    <Agent
      endpoint="/api/agent"
      attachments={{
        uploadUrl: '/api/files',
        fieldName: 'file',            // 表单字段名，默认 'file'
        urlField: 'data.url',         // 响应中文件 URL 路径，默认 'url'
        accept: 'image/*,.pdf',       // 允许类型，省略则不限
        maxSizeBytes: 20 * 1024 * 1024,
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
      }}
    />
  );
}
```

点击发送时，前端以 `multipart/form-data` POST 到 `uploadUrl`，期望返回 JSON（如 `{ "data": { "url": "https://files.example.com/uploads/order.pdf" } }`）。上传鉴权需在这里单独配置，不继承 `Agent request`。

## 方式二：自定义上传方法（支持业务返回码 / 已有 SDK）

需要校验 `code: 0`、加签或复用已有上传函数时，传 `attachments.dataSource`：

```ts
// src/agent-ui/services/attachments.ts
import type { AttachmentConfig } from '@za38.03/agent-ui-runtime';

export const attachments: AttachmentConfig = {
  accept: 'image/*,.pdf',
  maxSizeBytes: 20 * 1024 * 1024,
  dataSource: {
    async upload(file, { signal } = {}) {
      const body = new FormData();
      body.append('document', file, file.name);
      const res = await fetch('/business/documents/upload', {
        method: 'POST',
        body,
        signal,
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok || data.code !== 0) throw new Error('FILE_UPLOAD_FAILED');
      return data.result.downloadUrl; // 返回可访问的文件 URL 字符串
    },
  },
};
```

```tsx
<Agent endpoint="/api/agent" attachments={attachments} />
```

## 发送到 Agent 的消息格式

上传完成后，用户消息中的 PDF 附件会按如下 AG-UI 格式随请求发给后端：

```json ag-ui
{
  "type": "document",
  "source": {
    "type": "url",
    "value": "https://files.example.com/uploads/order.pdf",
    "mimeType": "application/pdf"
  },
  "metadata": { "filename": "order.pdf" }
}
```

## 刷新后的历史回显 {#刷新后的历史回显}

刷新页面后要继续显示附件，[历史会话接口](./history-backend)需以 LangChain 消息格式返回附件项：

```json
{
  "id": "user-1",
  "type": "human",
  "content": [
    {
      "type": "file",
      "source_type": "url",
      "url": "https://files.example.com/uploads/order.pdf",
      "mime_type": "application/pdf",
      "metadata": { "filename": "order.pdf" }
    }
  ]
}
```

图片项为 `{ "type": "image_url", "image_url": { "url": "https://files.example.com/uploads/photo.png" } }`。

> 浏览器与 Agent 都需要有权限访问该 URL（上传请求头不会自动带到预览/下载请求）；需要点击直接下载时由文件服务设置 `Content-Disposition: attachment`。

## 使用 `attachmentAdapter` 接管完整附件流程

需要选完文件立即上传或在移除附件时触发业务回调，可直接传 `<Agent attachmentAdapter={adapter} />`（优先级高于 `attachments`）。

适配器需实现 `accept`、`add({ file })`、`send(attachment, options?)`、`remove(attachment)`；也可以包装已有适配器扩展单个方法：

```tsx
import type { ConversationRuntimeProviderProps } from '@za38.03/agent-ui-runtime';

type ProjectAttachmentAdapter = NonNullable<ConversationRuntimeProviderProps['attachmentAdapter']>;

export function withRemoveNotice(
  adapter: ProjectAttachmentAdapter,
  onRemoved: (attachmentId: string) => void,
): ProjectAttachmentAdapter {
  return {
    accept: adapter.accept,
    add: input => adapter.add(input),
    send: (attachment, options) => adapter.send(attachment, options),
    async remove(attachment) {
      await adapter.remove(attachment);
      onRemoved(attachment.id);
    },
  };
}
```
