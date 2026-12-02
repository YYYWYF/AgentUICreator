# 主题与样式

内置三套主题：`violet`（默认）、`light`、`dark`。改主题传 `<Agent theme="..." />`，改品牌色与局部样式编辑 **`src/agent-ui/styles.css`**。

## 1. 切换内置主题 \{#默认主题}

```tsx
<Agent theme="dark" />
```

- 不传 `theme`：默认使用 `violet`，启用[主题切换控件](/plugins/theme-switch.md)后用户可在界面内自行切换。
- 受控切换：同时传入 `theme` 和 `onThemeChange`（见[主题切换示例](/development/agent-options.md#主题切换)）。

<figure className="plugin-preview">

![深色主题中的消息、输入区和会话列表](/images/agent-ui/appearance-dark.jpg)

<figcaption>theme="dark" 效果参考。</figcaption>
</figure>

## 2. 修改品牌色与主题变量

打开 `src/agent-ui/styles.css`，保留顶部的 `@import` 与 `@source`，在文件末尾追加覆盖规则：

```css
/* 更换 violet 主题的品牌色与基础圆角 */
:is(.agent-ui-root, .agent-ui-conversation)[data-theme="violet"] {
  --agent-brand: #1677ff;
  --agent-brand-solid: #0958d9;
  --radius: 0.75rem;
}
```

- **为什么要同时匹配 `.agent-ui-root` 和 `.agent-ui-conversation`？** 外框与会话/弹层各自读取主题根变量；只写在 `:root` 上会被主题默认值覆盖。
- 修改 `violet` 的 `--agent-brand` / `--agent-brand-solid` 后，悬停底色、边框、主要按钮与图表调色板会自动派生。

### 同时配置 `light` 与 `dark` 主题品牌色

`light` 和 `dark` 默认由 `--primary` 推导，如需与品牌色统一，显式关联：

```css
:is(.agent-ui-root, .agent-ui-conversation)[data-theme="light"] {
  --agent-brand: #1677ff;
  --agent-brand-solid: #0958d9;
  --primary: var(--agent-brand-solid);
  --primary-foreground: #ffffff;
  --ring: var(--agent-brand-solid);
  --sidebar-primary: var(--agent-brand-solid);
  --sidebar-primary-foreground: #ffffff;
}

:is(.agent-ui-root, .agent-ui-conversation)[data-theme="dark"] {
  --agent-brand: #69b1ff;
  --agent-brand-solid: #69b1ff;
  --primary: var(--agent-brand-solid);
  --primary-foreground: #10243a;
  --ring: var(--agent-brand-solid);
  --sidebar-primary: var(--agent-brand-solid);
  --sidebar-primary-foreground: #10243a;
}
```

### 单独调整输入框圆角与阴影

```css
:is(.agent-ui-root, .agent-ui-conversation)[data-theme="violet"] {
  --agent-composer-shadow: none;
  --agent-composer-focus-border: var(--agent-brand-solid);
}

:is(.agent-ui-root, .agent-ui-conversation)[data-theme="violet"]
  [data-slot="aui_composer-shell"] {
  border-radius: 12px;
}
```

## 3. 悬浮式与嵌入式的紧凑样式（Compact）

悬浮助手和嵌入式模板在 `violet` 下对面板边框、欢迎图标、建议卡片等有独立样式。改品牌色后如果这几处仍残留紫色，在 `styles.css` 末尾补上 compact 作用域覆盖：

```css
.agent-ui-root[data-theme="violet"]:has(:is(.agent-ui-assistant-shell, .agent-ui-embedded-shell)),
:is(.agent-ui-assistant-panel, .agent-ui-embedded-shell) .agent-ui-conversation[data-theme="violet"] {
  --agent-brand: #1677ff;
  --agent-brand-solid: #0958d9;
  --agent-composer-shadow: none;
  --agent-compact-panel-border: var(--border);
  --agent-compact-panel-shadow: 0 12px 32px rgb(0 0 0 / 12%);
  --agent-compact-identity-border: var(--agent-brand-border);
  --agent-compact-identity-background: var(--agent-brand-surface);
  --agent-compact-identity-color: var(--agent-brand-solid);
  --agent-compact-welcome-border: var(--agent-brand-border);
  --agent-compact-welcome-background: var(--agent-brand-surface);
  --agent-compact-welcome-icon: var(--agent-brand-solid);
  --agent-compact-welcome-shadow: none;
  --agent-compact-suggestion-border: var(--border);
  --agent-compact-suggestion-hover-border: var(--agent-brand-hover-border);
  --agent-compact-suggestion-hover-background: var(--agent-brand-hover);
  --agent-compact-suggestion-shadow: none;
  --agent-compact-suggestion-hover-shadow: none;
}
```

> 修改具体组件的局部样式，在 `plugins/<id>/index.tsx` 传入 `className` / `style`（见[定制官方插件](/development/component-customization.md#3-插件样式定制)）；改悬浮按钮和外框动画见[自定义 Shell](/development/shell-customization.md)。

***

## 公开 CSS Token 速查表

### 品牌与交互色

| Token                                                                                | 用途                  |
| ------------------------------------------------------------------------------------ | ------------------- |
| `--agent-brand` / `--agent-brand-solid`                                              | 品牌主色 / 实心强调色（按钮、图标） |
| `--agent-brand-subtle` / `--agent-brand-surface`                                     | 极淡品牌底色 / 轻量卡片底色     |
| `--agent-brand-hover` / `--agent-brand-selected`                                     | 悬停底色 / 选中底色         |
| `--agent-brand-border` / `--agent-brand-hover-border` / `--agent-brand-focus-border` | 品牌边框（常态 / 悬停 / 聚焦）  |
| `--agent-brand-focus-ring` / `--agent-brand-active`                                  | 半透明焦点光圈 / 激活强调色     |

### 基础背景、文字与边框

| Token                                    | 用途                  |
| ---------------------------------------- | ------------------- |
| `--background` / `--foreground`          | 基础背景 / 正文色          |
| `--card` / `--card-foreground`           | 卡片背景 / 文字           |
| `--popover` / `--popover-foreground`     | 弹层菜单背景 / 文字         |
| `--primary` / `--primary-foreground`     | 主要操作背景 / 文字         |
| `--secondary` / `--secondary-foreground` | 次要操作背景 / 文字         |
| `--muted` / `--muted-foreground`         | 弱化背景 / 次要提示文字       |
| `--accent` / `--accent-foreground`       | 交互强调背景 / 文字         |
| `--border` / `--input` / `--ring`        | 通用边框 / 输入框边框 / 焦点轮廓 |

### 状态、图表、侧栏与输入框

| Token                                                                                                | 用途                    |
| ---------------------------------------------------------------------------------------------------- | --------------------- |
| `--destructive` / `--agent-error-surface` / `--agent-error-border`                                   | 错误色 / 错误底色 / 错误边框     |
| `--success` / `--warning` / `--overlay`                                                              | 成功色 / 警告色 / 遮罩层       |
| `--chart-1` ～ `--chart-5`                                                                            | 图表五色调色板               |
| `--sidebar` / `--sidebar-foreground` / `--sidebar-primary` / `--sidebar-accent` / `--sidebar-border` | 侧栏配色                  |
| `--radius` / `--radius-sm` ～ `--radius-3xl`                                                          | 圆角阶梯（基础默认 `0.625rem`） |
| `--agent-composer-focus-border` / `--agent-composer-focus-ring` / `--agent-composer-shadow`          | 输入框聚焦边框、光圈与阴影         |

> 注意：`--color-*`、`--agent-ui-host-*`、`--aui-*` 为内部映射变量，请勿直接覆盖。全局字号、间距和图片资源不通过主题 Token 统一控制，按组件局部 CSS 或 props 调整。
