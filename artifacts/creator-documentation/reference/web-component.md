# `<agent-ui>`

`<agent-ui>` 是 Agent UI 发布的标准自定义元素，用于在 Vue、原生 HTML 或跨框架微前端页面中零 React 侵入地嵌入完整 AI 助理。

## 本地源码与类型 \{#配置与事件类型}

`agent-ui.js` 来自用户自己的 React 子工程。桥接类型 `AgentUIConfig`、`AgentUIElement` 和 `AgentUIEventDetails` 位于该工程的 `integrations/web-component-bridge/`；独立构建入口导出这些类型。宿主通过 DOM 配置和事件接入。

## 最小示例

```html
<agent-ui endpoint="/api/agent" locale="zh-CN" theme="light"></agent-ui>

<script type="module">
  await import('/agent-ui.js');

  const el = document.querySelector('agent-ui');
  el.addEventListener('agent-ready', event => {
    console.log('会话就绪：', event.detail.threadId);
  });
</script>
```

## Attributes 与 `config` 优先级 \{#attributes-与优先级}

`config` 中显式设置的字段优先于同名 HTML Attribute；更新 `config` 时必须赋一个**新对象**（直接原地修改属性不会触发更新）。

| HTML Attribute | `config` 字段     | 默认值        | 说明                                                              |
| -------------- | --------------- | ---------- | --------------------------------------------------------------- |
| `endpoint`     | `endpoint`      | 无          | AG-UI 接口地址；修改会重建会话并取消当前运行。                                      |
| `locale`       | `locale`        | `'zh-CN'`  | 界面语言（`'zh-CN' \| 'en-US'`）；修改保留会话和草稿。                           |
| `theme`        | `theme`         | `'violet'` | 主题（`'light' \| 'dark' \| 'violet'`）；修改保留会话和草稿。                  |
| `thread-id`    | `threadId`      | 新会话        | 初始打开的历史会话 ID；单助手修改会重建会话。                                        |
| —              | `beforeRequest` | 无          | 仅支持 JS property，用于发送前同步/异步准备请求参数。                               |
| —              | `appUIModel`    | 项目默认       | 仅支持 JS property，自定义布局与插件组合。                                     |
| —              | `agents`        | 无          | 仅支持 JS property，配置多助手数组（每项需唯一 `agentId`，用 `hidden` 切换显示保留后台运行）。 |

- 重复注册不会冲突；元素断开连接时释放服务，重新挂载会建立新会话。
- 历史会话、附件上传、评价等服务适配写在 React 生产工程中，通过 `agentProps` 注入后重新构建，见[业务服务接入](/development/service-integration.md#vue--html-服务适配位置)。

## CustomEvent 列表 \{#事件}

所有事件均支持 `bubbles` 与 `composed`，事件数据位于 `event.detail`（先绑定监听再插入 DOM，避免漏掉首次就绪事件）：

| 事件名             | `detail` 结构                                                                                     | 触发时机                  |
| --------------- | ----------------------------------------------------------------------------------------------- | --------------------- |
| `agent-ready`   | `{ threadId: string; agentId?: string }`                                                        | 前端会话已就绪（不代表后端服务必然可达）。 |
| `thread-change` | `{ threadId: string; agentId?: string }`                                                        | 初始绑定或切换会话后触发。         |
| `theme-change`  | `{ theme: 'light' \| 'dark' \| 'violet'; agentId?: string }`                                    | 用户在组件内点击切换主题时触发。      |
| `agent-error`   | `{ code: 'AGENT_UI_CONFIG_ERROR' \| 'AGENT_UI_RUNTIME_ERROR'; error: Error; agentId?: string }` | 配置或运行出错时触发。           |

## 高频实战用法

### 1. 动态更新主题或注入 `beforeRequest`

```ts
// 在独立 React 工程内，类型可从本地桥接入口导入。
import type { AgentUIElement } from './integrations/web-component-bridge/register';

const element = document.querySelector<AgentUIElement>('agent-ui');
if (element) {
  element.config = {
    ...element.config,
    theme: 'dark',
    beforeRequest: () => ({ forwardedProps: { ctx: { channel: 'vue-portal' } } }),
  };
}
```

### 2. 多助手模式下通过 `element.agents` 触发提问

```ts
// 在独立 React 工程内，类型可从本地桥接入口导入。
import type { AgentUIElement } from './integrations/web-component-bridge/register';

export async function askAssistant(element: AgentUIElement, prompt: string) {
  const host = element.agents?.agent('customer-service');
  if (!host || host.getSnapshot().status !== 'ready') return;
  await host.sendMessage(prompt);
}
```

## 相关链接

- [Vue 接入](/development/vue.md) · [HTML 与其他框架嵌入](/development/web-component.md)
- [多 Agent 与工作流入口](/development/multiple-agents.md)
