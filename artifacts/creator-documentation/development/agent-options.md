# Agent 参数与配置

常用参数直接传给 `<Agent />`，完整 Props 列表见 [`<Agent />` API 参考](/reference/agent.md)。

## 1. 基础配置与用户信息

```tsx
import { Agent } from './agent-ui';

export function Chat() {
  return (
    <Agent
      endpoint="/api/agent"
      locale="zh-CN"
      theme="violet"
      user={{ userId: 'u-1', userName: '张三', avatar: '/avatar.png' }}
    />
  );
}
```

- 鉴权请求头与 Cookie 通过 `request={{ headers, credentials }}` 传入（见[连接 AG-UI 服务](/development/connect-agent.md#请求头与鉴权)）。
- 附件上传、回复评价、历史数据源配置见[服务接入总览](/development/service-integration.md)。

## 2. 欢迎语与推荐问题

在 `src/agent-ui/application/locales.ts` 中覆盖默认文案（或在 `<Agent locales={...} />` 按页面局部覆盖）：

```ts
export const locales = {
  'zh-CN': {
    conversation: { welcome: '你好，有什么可以帮你？', welcomeDescription: '' },
    starterSuggestions: {
      architectureTitle: '查询订单',
      architectureLabel: '输入单号快速定位',
      architecturePrompt: '帮我查询最近的异常订单',
    },
  },
  'en-US': {
    conversation: { welcome: 'How can I help?', welcomeDescription: '' },
    starterSuggestions: {
      architectureTitle: 'Check orders',
      architectureLabel: 'Locate by order ID',
      architecturePrompt: 'Check my recent failed orders',
    },
  },
};
```

- 默认 3 条推荐问题对应键前缀为 `architecture*`、`debug*`、`next*`；要改数量或动态生成列表，见[推荐问题插件](/plugins/conversation-suggestions.md#设置建议内容)。

## 3. 传入业务参数与页面上下文 \{#传入业务上下文}

- **传业务 JSON（写入 `forwardedProps.ctx`）**：

```tsx
<Agent endpoint="/api/agent" ctx={{ orderId: selectedOrder.id, scene: 'order-detail' }} />
```

- **每次发送前同步读取页面上下文（写入 `RunAgentInput.context`）**：

```tsx
<Agent
  endpoint="/api/agent"
  getRunContext={() => [
    { description: 'selectedOrder', value: JSON.stringify(selectedOrder) },
  ]}
/>
```

更多传参方式见[传递业务参数](/development/business-context.md#业务参数-ctx)；需要异步拉取数据时用 [`beforeRequest`](/development/connect-agent.md#发送前准备请求)。

## 4. 受控切换主题 \{#主题切换}

内置 `violet`（默认）、`light`、`dark`。由业务页面控制主题并同步界面内的切换按钮时，同时传 `theme` 与 `onThemeChange`：

```tsx
const [theme, setTheme] = useState<AgentUITheme>('violet');
return <Agent theme={theme} onThemeChange={setTheme} />;
```

改品牌色与 CSS 变量见[主题与样式](/development/theme-and-styling.md#默认主题)。

## 5. 受控切换语言 \{#界面语言切换}

支持 `zh-CN`（默认）与 `en-US`：

```tsx
const [locale, setLocale] = useState<'zh-CN' | 'en-US'>('zh-CN');
return <Agent locale={locale} onLocaleChange={setLocale} />;
```

## 6. 初始化时打开已有会话 \{#打开已有会话}

```tsx
<Agent initialThreadId={threadId} />
```

`initialThreadId` 仅在首次挂载时生效，需先接入[历史会话服务](/development/history-backend.md)。如需在首次发送前向后端申请新 `threadId`，请使用 [`beforeRequest`](/development/connect-agent.md#发送前准备请求)。
