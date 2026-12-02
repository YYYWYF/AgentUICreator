# 手动启用与替换官方插件

官方插件库包含 49 个插件，新建工程默认启用 23～24 个；其余按需插件可按以下步骤手动启用。此外，你也可以使用自有组件库（如 Ant Design）替换任意官方插件的界面实现。

## 1. 手动启用官方插件

### 第 1 步：查插件 ID 与放置位置

在[插件默认启用情况](/plugins/default-plugins.md)找到目标 ID：

- **后台服务 / 消息渲染插件**（如 `chart-message`、`web-search`、`retrieval-chunks`、`ask-user-question`、`generated-file-message`）：放入 `app-ui.json` 顶层的 `applicationPlugins`。
- **界面控件插件**（如 `theme-switch`、`locale-switch`、`feedback-actions`、`mention-trigger`、`slash-command-trigger`）：放入对应父容器的 `slots.<插槽名>`（插槽名查[官方插槽地图](/reference/slot-map.md)）。

部分插件依赖前置服务：

- `theme-switch` → `theme-provider`（默认已开）
- `locale-switch` → `locale-provider`（默认已开）
- `slash-command-trigger` → 建议同时开启 `conversation-command-source`

### 第 2 步：在 `src/agent-ui/app-ui.json` 追加实例

```json
// 示例 A：开启图表消息渲染
{
  "applicationPlugins": [
    { "pluginId": "chart-message" }
  ]
}
```

```json
// 示例 B：在回复底栏开启赞/踩评价按钮
{
  "pluginId": "response-footer",
  "slots": {
    "actions": [
      { "pluginId": "copy-action" },
      { "pluginId": "reload-action" },
      { "pluginId": "feedback-actions" }
    ]
  }
}
```

### 第 3 步：同步注册表

在 Creator 发送 `/sync`，或在项目根目录运行同步脚本（会自动生成缺失的插件薄入口与 `registry.generated.ts`，不覆盖已有改动）：

```js
// scripts/sync-agent-ui.mjs
import { synchronizeAgentUIPluginRegistry } from '@za38.03/agent-ui-creator/project/dev';

console.log(await synchronizeAgentUIPluginRegistry(process.cwd()));
```

```sh
node scripts/sync-agent-ui.mjs
```

***

## 2. 原地替换官方插件 UI（推荐） \{#原地替换官方插件}

想用自己的组件完全重写某个区域时，**直接重写 `src/agent-ui/plugins/<插件ID>/index.tsx`**，删掉官方 npm 导入，保留原有的导出名和同目录 `manifest.json` / `definition.ts`。无需同步注册表，也无需源码接管。

### 示例 1：替换「开场建议（`conversation-suggestions`）」

```tsx
// src/agent-ui/plugins/conversation-suggestions/index.tsx
import { usePluginActions } from '@za38.03/agent-ui-plugins';

const PROMPTS = ['查询今日待处理工单', '汇总本周高优客户反馈', '生成分期说明话术'];

export function ConversationSuggestionsPlugin() {
  const { sendMessage } = usePluginActions();
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {PROMPTS.map(text => (
        <button key={text} type="button" onClick={() => void sendMessage(text)}>
          {text}
        </button>
      ))}
    </div>
  );
}
```

### 示例 2：替换带子插槽的容器（如 `composer`）

通过 `useComposer()` 控制草稿与发送，用 `renderSlot(...)` 决定保留哪些子插件：

```tsx
// src/agent-ui/plugins/composer/index.tsx
import { useComposer } from '@za38.03/agent-ui-plugins';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';

export function ConversationComposerPlugin({ renderSlot }: UIPluginComponentProps) {
  const composer = useComposer();

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        if (!composer.isRunning && composer.text.trim()) void composer.send();
      }}
    >
      {renderSlot('beforeInput')}
      {renderSlot('triggers')}
      <textarea
        rows={3}
        value={composer.text}
        onChange={e => composer.setText(e.target.value)}
        placeholder="输入你的问题…"
      />
      <div>
        {renderSlot('leadingActions', null, { layout: 'inline' })}
        {composer.isRunning ? (
          <button type="button" onClick={() => composer.cancel()}>停止</button>
        ) : (
          <button type="submit" disabled={!composer.text.trim()}>发送</button>
        )}
      </div>
    </form>
  );
}
```

## 3. 用独立 ID 的自定义插件替换插槽

如果需要保留原官方插件以便随时恢复：

1. 按[创建自定义插件](/development/create-plugin.md)新建插件，并在 `manifest.json` 填入目标插槽要求的 `capabilities`（查[官方插槽地图](/reference/slot-map.md)）。
2. 在 `app-ui.json` 中把原插件设为 `"enabled": false`，并在同一插槽放入你的新插件实例。
3. 运行 `/sync` 或 `node scripts/sync-agent-ui.mjs`。

***

## 替换不同类型插件时需保留的契约

| 插件类型                                 | 需保留的契约                                                                         | 常用替代 Hook / API                                          |
| ------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| 普通展示/按钮（`copy-action` 等）             | 保持组件导出名一致即可                                                                    | `useConversation`、`usePluginActions`、`useResponse`       |
| 容器插件（`composer`、`response-footer` 等） | 需保留子插件时调用 `renderSlot` / `renderScopedSlot`                                    | `useComposer`、[官方插槽地图](/reference/slot-map.md)           |
| 渲染器插件（`tool-result`、`reasoning` 等）   | 用 `usePluginRenderScope()` 读取当前消息/工具数据                                         | [子插槽与 Scope API](/reference/plugin-definition.md#组件与子插槽) |
| 后台具名消息/工具插件（`chart-message` 等）       | 保留 `definition.ts` 的 `dataMessageUIs` / `toolkit` 注册名与 `Component: () => null` | `defineDataMessageUI`、`toolkit`                          |
| 外壳（Shell）                            | 直接改 `application/shell/`；关闭面板时用 `hidden` 保持挂载                                  | [自定义 Shell](/development/shell-customization.md)         |
