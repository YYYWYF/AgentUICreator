# 业务服务接入总览

完成 `<Agent />` 页面挂载后，可按业务需要逐项接入下列服务，无需一次性实现全部接口。

## 服务接入入口

| 服务能力                                                | 接入入口                                                                                    | 说明                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Agent 对话与工作流](/development/connect-agent.md)       | `<Agent endpoint request beforeRequest fetch />`                                        | POST AG-UI 请求并接收 SSE 事件流                                                      |
| [历史会话](/development/history-backend.md)             | `src/agent-ui/services/conversations/data-source.ts`                                    | 实现 `list / get / delete / rename / archive / unarchive`（支持 `nextCursor` 游标分页） |
| [附件上传](/development/attachment-upload.md)           | `<Agent attachments={...} />`                                                           | 默认 Base64；支持 HTTP 上传或自定义 `dataSource.upload()`                                |
| [回复评价](/development/feedback-service.md)            | `<Agent feedback={...} />`                                                              | JSON 提交赞/踩评价，或自定义 `dataSource.submit()`                                       |
| [@ 提及与 / 命令](/development/composer-sources.md)      | `plugins/mention-trigger/index.tsx`、`plugins/conversation-command-source/definition.ts` | `@` 异步搜索候选；`/` 远程命令或本地动作                                                      |
| [前端工具与页面操作](/development/frontend-tools.md)         | `<Agent toolkit={...} />` / `frontendTools`                                             | 渲染交互表单收集用户输入，或执行页面方法                                                          |
| [传递业务参数](/development/business-context.md)          | `<Agent ctx={...} getRunContext={...} />`                                               | 随请求附带业务 JSON 或页面上下文                                                           |
| [自定义 AG-UI 事件](/development/custom-ag-ui-events.md) | 项目插件的 `index.tsx` 与 `definition.ts`                                                     | 将自定义事件渲染为业务消息卡片                                                               |
| [语音转写](/development/speech-to-text.md)              | `<Agent dictation={{ websocketUrl }} />`                                                | WebSocket 流式 PCM 转写，识别结果写入草稿                                                  |
| 一号通登录（开发中）                                          | [一号通登录](/development/auth-service.md)                                                   | 当前由外部系统完成登录，通过 `request.headers` 与 `user` 传入                                  |

## 组合多项服务

多项服务配置可直接传入同一个 `<Agent />` 实例：

```tsx
import { Agent } from './agent-ui';
import { attachments } from './agent-ui/services/attachments';
import { feedback } from './agent-ui/services/feedback';

export function AssistantPage() {
  return (
    <Agent
      endpoint="/api/agent"
      attachments={attachments}
      feedback={feedback}
      onError={error => console.error('AGENT_UI_SERVICE_ERROR', error)}
    />
  );
}
```

## 服务鉴权配置 \{#服务鉴权配置}

`<Agent request={{ headers, credentials }} />` **仅作用于 AG-UI 对话请求**；其余服务需独立配置鉴权：

- **历史会话**：在 `services/conversations/data-source.ts` 的 `conversationConnection.headers()` 中返回请求头（每次请求动态获取）。
- **附件上传与回复评价**：在各自的 `attachments` / `feedback` 配置或自定义 `dataSource` 中设置 `headers` 与 `credentials`。
- 浏览器侧仅携带用户登录凭据，模型 API Key 等服务端密钥应保存在业务网关。

## Vue / HTML 的服务适配位置 \{#vue--html-服务适配位置}

`endpoint`、语言与主题可直接由宿主页面配置；涉及函数回调（自定义 `fetch`、附件/评价/历史数据源）的逻辑需编写在**生成该 Web Component 的 React 工程**中，重新构建后再交由宿主加载。

使用 `web-component-bridge` 时，在 `src/agent-ui/application/AgentUICompatibilityRoot.tsx` 中通过 `agentProps` 透传服务配置：

```tsx
import { AgentUICompatibilityRoot as CompatibilityRoot } from '@za38.03/agent-ui-runtime/ui';
import type { ComponentProps } from 'react';
import { ProjectProvider } from './project-config';
import { attachments } from '../services/attachments';

export function AgentUICompatibilityRoot(props: ComponentProps<typeof CompatibilityRoot>) {
  return (
    <ProjectProvider>
      <CompatibilityRoot {...props} agentProps={{ ...props.agentProps, attachments }} />
    </ProjectProvider>
  );
}
```

若直接使用官方默认 Web Component 而非自建产物，无法通过 HTML attribute 注入函数，需切换为[定制 React 产物接入](/development/vue.md#定制-react-产物接入)。

***

## 各服务能力边界

| 能力        | 已支持                                                                           | 需业务自行实现                        |
| --------- | ----------------------------------------------------------------------------- | ------------------------------ |
| AG-UI 对话  | 自定义 `fetch`、鉴权、流式响应、工具续传、审批恢复                                                 | 非标准协议需在 `fetch` 内转换为 AG-UI SSE |
| 历史会话      | 列表（含 `nextCursor` 分页）、详情、删除、重命名、归档                                            | 服务端搜索与消息持久化                    |
| 附件        | Base64、HTTP 上传、自定义 `dataSource`、类型/大小校验与取消                                    | 分片上传、断点续传、进度展示与文件访问权限          |
| 评价        | 提交赞/踩和可选说明、自定义业务返回码                                                           | 评价回读与撤回                        |
| `@` / `/` | 异步搜索、远程命令加载、本地动作回调                                                            | 账号切换后的缓存刷新与命令权限校验              |
| 业务参数      | `ctx` 传 JSON、`getRunContext` 同步传上下文                                           | 异步数据预加载与服务端权限校验                |
| 程序化媒体发送   | `sendMessage()` 支持文本及图片/音视频/文档 URL（见[示例](/reference/use-agent.md#发送已有附件-url)） | 仅接受 HTTP(S) URL，远程文件校验由后端负责    |
