# `<Agent />`

`<Agent />` 是项目生成目录导出的 React 助理组件，负责建立会话、挂载所有已启用插件并渲染所选形态的外壳（工作台 / 悬浮助手 / 嵌入式）。

## 导入与签名

```tsx
import { Agent, type AgentProps } from './agent-ui';

declare function Agent(props: AgentProps): ReactElement;
```

## 最小示例

```tsx
import { Agent } from './agent-ui';

export function AssistantPage() {
  return (
    <Agent
      endpoint="/api/agent"
      locale="zh-CN"
      theme="light"
      onError={error => console.error('AGENT_UI_ERROR', error)}
    />
  );
}
```

## 核心 Props

服务地址、鉴权、主题、语言和业务服务配置**始终传给 `<Agent />`**（即使外层套了 `<AgentUIProvider>` 也一样）。

| 属性                                       | 类型                                                                       | 说明                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `endpoint`                               | `string`                                                                 | AG-UI 接口地址（自定义 `fetch` 自行决定地址时可省略）。变更会重建会话；同会话切工作流请用按次 `endpoint`。                                                        |
| `request`                                | `{ headers?: Record<string, string>; credentials?: RequestCredentials }` | 自定义 HTTP 请求头（如 Bearer Token）与 Cookie 策略。                                                                                  |
| `beforeRequest`                          | `AgentUIBeforeRequest`                                                   | 每次发送前同步/异步准备请求字段（如向后端申请 `threadId`）。                                                                                      |
| `fetch`                                  | `(url: string, init: RequestInit) => Promise<Response>`                  | 自定义流式传输函数，用于网关包装或协议转换。                                                                                                    |
| `ctx`                                    | `AgentUIContext`                                                         | 每次请求默认附带的业务 JSON，后端从 `forwardedProps.ctx` 读取。                                                                             |
| `getRunContext`                          | `ConversationRunContextGetter`                                           | 每次请求前同步读取页面摘要，放入 `RunAgentInput.context`。                                                                                 |
| `initialThreadId`                        | `string`                                                                 | 初始化时直接打开的已有会话 ID（需配合历史会话服务）。                                                                                              |
| `syncThreadToUrl`                        | `boolean`                                                                | [自动同步会话](/development/agent-options.md#打开已有会话)到网址的 `threadId` 查询参数，默认关闭。                                                  |
| `threadId`                               | `string \| undefined`                                                    | 业务控制的当前会话 ID，与 `onThreadIdChange` 配合使用，优先于网址同步。                                                                           |
| `onThreadIdChange`                       | `(threadId: string \| undefined) => void`                                | 界面切换会话时通知业务，新会话尚未建立时传入 `undefined`。                                                                                       |
| `conversationTitle`                      | `(firstMessageText: string) => string \| undefined`                      | 同步生成新会话的初始本地标题；未配置或返回空白、`undefined` 时使用第一条用户消息的文字，已有标题保持不变。                                                               |
| `locale` / `defaultLocale`               | `'zh-CN' \| 'en-US'`                                                     | 受控或默认语言，默认 `'zh-CN'`；配合 `onLocaleChange` 实现受控切换。                                                                          |
| `locales`                                | `Partial<Record<AgentUILocaleCode, AgentUILocaleOverrides>>`             | 覆盖官方内置文案（如欢迎语、占位提示）。                                                                                                      |
| `theme` / `onThemeChange`                | `'light' \| 'dark' \| 'violet'`                                          | 受控主题与切换回调；不传时默认 `'violet'` 并允许内置切换。                                                                                       |
| `assistantPanelWidth`                    | `number`                                                                 | 悬浮助手面板宽度（px），受视口宽度约束。                                                                                                     |
| `user`                                   | `{ userId?: string; userName?: string; avatar?: string } \| null`        | 用户展示资料（仅用于展示，不用于接口鉴权）；传 `null` 显示未登录态。                                                                                    |
| `conversationDataSource`                 | `ConversationDataSource`                                                 | 历史会话数据源（`list` / `get` / `delete` / `rename` / `archive` / `unarchive` / [`stream`](/development/history-backend.md#续流)）。 |
| `attachments` / `feedback` / `dictation` | 对应服务配置或 `false`                                                          | 附件上传、回复评价、语音转写配置，传 `false` 关闭对应能力。                                                                                        |
| `toolkit`                                | `ConversationToolkit`                                                    | 注册后端工具自定义卡片（`backend`）、交互提问（`human`）与前端工具（`frontend`）。                                                                    |
| `appEventSchemas`                        | `AppEventSchemas`                                                        | 注册并校验后端 `CUSTOM` 业务事件 Schema，供事件 Hook 订阅。                                                                                 |
| `onError`                                | `(error: Error) => void`                                                 | 应用或运行出错时的统一回调。                                                                                                            |

## 高频实战用法

### 1. 带鉴权、业务上下文与自定义工具卡片

```tsx
import { Agent } from './agent-ui';
import { agentUIProject } from './agent-ui/application/project-config';

export function CustomerDeskAssistant({ token, customerId }: { token: string; customerId: string }) {
  return (
    <Agent
      endpoint="/api/customer-desk/agent"
      request={{ headers: { Authorization: `Bearer ${token}` }, credentials: 'include' }}
      ctx={{ customerId, scene: 'service-workbench' }}
      toolkit={{
        ...agentUIProject.baseConversationToolkit,
        query_customer_profile: {
          type: 'backend',
          display: 'standalone',
          render: ({ result }) => <pre>{JSON.stringify(result, null, 2)}</pre>,
        },
      }}
    />
  );
}
```

### 2. 收起面板时保持会话在后台继续运行

控制显隐请用 `hidden` 或 CSS `display: none`，**不要**用条件渲染 `{open && <Agent />}`，避免卸载中断当前流式回复：

```tsx
export function SideAssistant({ open }: { open: boolean }) {
  return (
    <aside hidden={!open} style={{ height: '100%' }}>
      <Agent endpoint="/api/agent" locale="zh-CN" />
    </aside>
  );
}
```

### 3. 自定义新会话标题

```tsx
<Agent
  endpoint="/api/agent"
  conversationTitle={text => text.replace(/\s+/g, ' ').trim().slice(0, 20)}
/>
```

回调接收第一条用户消息的文字（多个文字段以换行连接，并去掉首尾空白），仅用于首次生成本地标题，不修改消息或自动保存到后端。后续消息不会重新起标题；第一条消息没有文字时保持默认未命名状态。

## 相关链接

- [React 接入指南](/development/react.md) · [连接 AG-UI 服务](/development/connect-agent.md)
- [Agent 配置示例](/development/agent-options.md) · [自定义工具卡片与前端工具](/development/frontend-tools.md)
- [`<AgentUIProvider />`](/reference/agent-ui-provider.md) · [`useAgent`](/reference/use-agent.md)
