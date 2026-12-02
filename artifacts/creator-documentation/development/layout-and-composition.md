# 布局与插件组合

**布局结构、区域尺寸及插件启停在 `src/agent-ui/app-ui.json` 中配置。** 组件样式、Props 与文案定制则在 `plugins/<id>/index.tsx` 中完成（见[定制官方插件](/development/component-customization.md)）。

`app-ui.json` 包含两个顶层字段：

- `root`：页面布局树，定义界面分区与各区域承载的插件。
- `applicationPlugins`：应用级插件列表，用于注册不直接占据布局区域的后台服务与消息渲染器（如主题、语言、会话服务、图表渲染器等）。

## 1. 布局节点概览 \{#布局节点入门}

布局树由 6 种容器节点构成，支持嵌套组合：

| 节点 `type` | 用途                                                | 子内容字段                             |
| --------- | ------------------------------------------------- | --------------------------------- |
| `row`     | 水平排列（`sizes` 控制各列宽度）                              | `children: [...]`                 |
| `column`  | 垂直排列（`sizes` 控制各行高度）                              | `children: [...]`                 |
| `panel`   | 包裹单个区域，设置 `width` / `minWidth` / `collapsedWidth` | `child: {...}`                    |
| `slot`    | 承载插件实例的布局节点                                       | `plugins: [...]`                  |
| `stack`   | 多分支切换容器，每次展示一个分支                                  | `children: [...]` + `activeIndex` |
| `sidebar` | 侧栏导航与主体内容组合                                       | `items` + `content`               |

**最小完整示例**（左侧 240px 工单列表，右侧上方详情、下方操作区）：

```json
{
  "applicationPlugins": [],
  "root": {
    "type": "row",
    "gap": 12,
    "sizes": ["240px", "minmax(0, 1fr)"],
    "children": [
      {
        "type": "panel",
        "minWidth": 200,
        "child": {
          "type": "slot",
          "plugins": [{ "pluginId": "ticket-list" }]
        }
      },
      {
        "type": "column",
        "gap": 12,
        "sizes": ["minmax(0, 1fr)", "auto"],
        "children": [
          { "type": "slot", "plugins": [{ "pluginId": "ticket-details" }] },
          { "type": "slot", "plugins": [{ "pluginId": "ticket-actions" }] }
        ]
      }
    ]
  }
}
```

> 区分两类插槽：布局节点的 `type: "slot"` 通过 `plugins` 配置区域插件；插件对象上的 `slots.<名称>` 用于配置该插件内部开放的子插槽（例如输入区内的操作按钮）。

## 2. 调整插件顺序、子插件与启停

### 调整子插件顺序

交换父插件 `slots` 数组中对应对象的顺序即可，例如调整输入区按钮排列：

```json
{
  "pluginId": "composer",
  "slots": {
    "leadingActions": [
      { "pluginId": "add-attachment-action" },
      { "pluginId": "dictation-action" }
    ],
    "submitAction": [
      { "pluginId": "submit-action" }
    ]
  }
}
```

<figure className="plugin-preview">

![输入区左下角的附件入口与右下角的语音和发送入口](/images/plugins/composer.png)

<figcaption>输入区子插槽位置示意：左侧为附件入口，右侧为语音与发送入口。</figcaption>
</figure>

### 启用与停用插件

在目标插件实例上设置 `"enabled": false` 即可隐藏（省略该字段时默认启用）：

```json
{
  "pluginId": "add-attachment-action",
  "enabled": false
}
```

- `pluginId` 指定插件实现，`id` 标识当前实例（已有实例 `id` 请保持不变）。
- 增删插件实例后，需执行同步脚本或 Creator `/sync` 更新注册表（见[启用与替换插件](/development/enable-and-replace-plugins.md)）。

## 3. 调整尺寸与窄屏抽屉

### 调整区域尺寸

修改 `row` 或 `column` 的 `sizes`（与 `children` 按顺序一一对应）及 `gap`：

```json
{
  "sizes": ["280px", "minmax(0, 1fr)"],
  "gap": 12
}
```

- 悬浮助手外框宽度通过 `<Agent assistantPanelWidth={480} />` 或编辑 `application/shell/` 调整。
- 插件内部的按钮间距与换行应在对应 `plugins/<id>/index.tsx` 中通过 Props 或样式调整，而非在 JSON 的 `slots` 中配置宽度。

### 宽屏并排与窄屏抽屉

<figure className="plugin-preview">

![桌面宽度下聊天区与右侧会话列表并排](/images/guide/examples/20261106/layout-desktop.jpg)

<figcaption>宽屏状态：会话列表与对话区并排展示。</figcaption>
</figure>

<figure className="plugin-preview">

![窄屏下打开的会话列表抽屉和右上角关闭按钮](/images/guide/examples/20261106/layout-narrow-open.jpg)

<figcaption>窄屏状态：会话列表自动收起为抽屉，支持按需展开与关闭。</figcaption>
</figure>

在 `row` 节点上配置 `responsive` 字段：

```json
{
  "type": "row",
  "gap": 12,
  "sizes": ["280px", "minmax(0, 1fr)"],
  "responsive": {
    "type": "drawer",
    "primaryIndex": 1,
    "drawerIndex": 0,
    "minPrimaryWidth": 360
  },
  "children": [
    { "type": "slot", "plugins": [{ "pluginId": "conversation-thread-list" }] },
    { "type": "slot", "plugins": [{ "pluginId": "conversation-surface" }] }
  ]
}
```

- `primaryIndex` 与 `drawerIndex` 从 0 开始，分别指定主区域与抽屉区域。
- `minPrimaryWidth` 为主区域保留的最小宽度；当 `row` 容器宽度不足以同时容纳主区域与侧栏时，自动切换为抽屉模式。

## 4. 使用 Stack 切换视图并保持挂载 \{#stack-navigation}

如需通过菜单或按钮切换多个主视图，且切换离开对话视图时保持后台生成不中断，可为 `stack` 配置 `id`、`viewIds` 与 `keepMounted: true`：

```json
{
  "type": "stack",
  "id": "main",
  "viewIds": ["chat", "files"],
  "keepMounted": true,
  "children": [
    { "type": "slot", "plugins": [{ "pluginId": "conversation-surface" }] },
    { "type": "slot", "plugins": [{ "pluginId": "my-files" }] }
  ]
}
```

在触发切换的插件中声明 `inject: ['agent-ui.stack-navigation']`，调用 `selectView` 切换分支：

```tsx
import { usePluginService } from '@za38.03/agent-ui-plugins';
import { STACK_NAVIGATION_SERVICE, type StackNavigationService } from '@za38.03/agent-ui-runtime/contracts';

export function OpenFilesButton() {
  const navigation = usePluginService<StackNavigationService>(STACK_NAVIGATION_SERVICE);
  return (
    <button type="button" onClick={() => navigation?.selectView('main', 'files')}>
      查看文件
    </button>
  );
}
```

完整菜单联动见[功能菜单插件](/plugins/navigation-menu.md#content-switching)；如需在对话右侧动态展开多标签面板，请使用[多内容侧栏](/plugins/workbench-panel.md)。

***

## 完整节点字段、Sidebar 与官方插槽参考

### Row / Column / Panel 常用字段

| 字段                            | 说明                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `sizes`                       | 与 `children` 等长；数字表示 `fr` 权重，字符串为 CSS Grid 轨道（如 `"280px"`、`"minmax(0, 1fr)"`）。 |
| `gap`                         | 子区域间距（px）。                                                                     |
| `panel.width` / `height`      | 数字（px）或 CSS 尺寸字符串（如 `"100%"`、`"24rem"`）；不支持 `1fr`。                             |
| `panel.minWidth` / `maxWidth` | 最小/最大宽度（px）。                                                                   |
| `panel.resizable`             | 设为 `true` 开启横向拖动调宽。                                                            |
| `panel.collapsedWidth`        | 折叠后的宽度（px），启用手动折叠并保持子组件挂载；祖先节点附加 `data-layout-panel-state="compact"`。          |

### Sidebar 侧栏布局

```json
{
  "type": "sidebar",
  "defaultActive": "conversations",
  "header": { "type": "slot", "plugins": [{ "pluginId": "agent-identity" }] },
  "items": [
    {
      "id": "conversations",
      "child": { "type": "slot", "plugins": [{ "pluginId": "conversation-thread-list" }] }
    }
  ],
  "content": { "type": "slot", "plugins": [{ "pluginId": "conversation-surface" }] }
}
```

- `defaultActive`：初始激活项 ID，或设为 `null` 表示默认收起。
- `items` 中的插件需在 `manifest.sidebar` 声明图标；对话区应置于 `content` 中以保持持续挂载。
- Sidebar 会按容器宽度自动在侧栏与抽屉模式间切换，无需配置 `row.responsive`。

### 常用官方插槽

| 父插件                        | 插槽名                                                   | 用途               |
| -------------------------- | ----------------------------------------------------- | ---------------- |
| `conversation-surface`     | `emptyWelcome` / `emptySuggestions`                   | 空会话欢迎内容 / 推荐问题   |
| `conversation-surface`     | `composer`                                            | 底部输入区            |
| `conversation-surface`     | `reasoningGroup` / `toolGroup` / `toolFallback`       | 思考过程、工具分组、单次工具卡片 |
| `conversation-surface`     | `assistantResponseFooter`                             | 回复底部操作栏          |
| `composer`                 | `beforeInput` / `triggers`                            | 输入框上方区域（如引用、触发器） |
| `composer`                 | `leadingActions` / `trailingActions` / `submitAction` | 附件、语音、发送按钮       |
| `response-footer`          | `actions`                                             | 复制、重试、评价、导出      |
| `conversation-thread-list` | `headerActions`                                       | 新建会话等列表操作        |

完整列表见[官方插槽与能力地图](/reference/slot-map.md)。

### 自定义插件开放内部插槽

1. 在 `manifest.json` 的 `slots.children` 中声明插槽名称、允许的 `capabilities` 与数量约束。
2. 在组件内调用 `renderSlot('actions')` 渲染子插槽。
3. 在 `app-ui.json` 中向该插件的 `slots.actions` 添加子插件实例并同步注册表。
