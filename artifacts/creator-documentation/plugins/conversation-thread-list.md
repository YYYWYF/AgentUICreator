# 会话列表（conversation-thread-list）

## 功能与效果


![会话列表界面](/images/plugins/conversation-thread-list.png)

在侧栏搜索、切换和管理历史会话，默认按时间分组，不显示已归档会话区域。

展示历史会话列表，内置标题搜索、时间分组、分页加载以及重命名／归档／删除等操作。已归档会话区域默认不显示，归档、取消归档能力及接口保留，应用可自行选择展示位置。所在侧栏 Panel 手动收起时，列表隐藏但保持挂载，重新展开后恢复列表位置与搜索条件。

## 数据来源与显示条件



- **历史与操作接口**：按[历史服务接入](/development/history-backend.md)配置列表和详情接口；重命名、归档与取消归档通过业务接口执行（缺失或失败时会提示错误），请求约定见[会话管理接口](/development/history-backend.md#重命名归档与取消归档)。默认列表不展示已归档记录，但继续保留这些记录及其操作能力。
- **分页与加载更多**：默认 `loadMoreMode="manual"`，点击「加载更多」才请求下一页；直接设置组件属性 `loadMoreMode="scroll"` 后，历史会话列表接近底部时会自动加载，不显示「加载更多」按钮，加载期间只显示两行列表占位。折叠／展开分组不会发起分页，需等用户下一次在列表内向下滚动才恢复自动加载；折叠后不足一屏时保持现状，不自动补满。折叠前已经发出的请求仍正常完成。只有下方会话列表滚动，搜索框与上方菜单保持固定。加载中不会重复请求；失败后停止自动加载，点击「重试」继续同一页。数据源返回的 `nextCursor` 为 `null` 或未提供时，不再发起分页请求，并隐藏占位。
- **搜索与默认分组**：搜索实时过滤已加载的普通会话；应用显式开启归档区时也会过滤该区域。未传自定义规则时，按浏览器本地日期分为「今天 / 昨天 / 更早」，组内保留接口返回顺序，未带有效日期的本地新会话排在「今天」组最前，加载更多的记录自动归入对应日期组。每组默认展开，点击分组标题可独立收起／展开；自定义分组也支持相同操作。
- **新建会话入口**：新建会话按钮由[功能菜单（navigation-menu）](/plugins/navigation-menu.md)提供，会话列表只负责展示和管理已有会话。

## 常见定制





以下定制均在生成项目 `sourceRoot` 下的 `plugins/conversation-thread-list/index.tsx` 中完成，**无需接管源码**。

工作台项目在该文件中渲染 `<Implementation>`，悬浮助手／嵌入式项目在弹窗中渲染 `<CanonicalConversationThreadList>`。修改时请**保留文件中原有的 `snapshot`、`serviceAvailable`、`onRefresh`、`theme` 和 `onSelect` 等属性**，并将新增属性放在 `{...props}` 之后，避免被展开属性覆盖。

| 想调整什么                         | 配置方式                                                            |
| ----------------------------- | --------------------------------------------------------------- |
| 开关搜索框、归档功能或重命名／删除菜单           | `options`（如 `options={{ archive: false }}` 或 `options={false}`） |
| 扩展额外菜单项、重排或按行隐藏菜单             | `menu={(defaultItems, item) => [...]}`                          |
| 切换手动加载或滚动自动加载                 | `loadMoreMode="manual"`（默认）或 `loadMoreMode="scroll"`            |
| 自定义时间分段（如近 7 天 / 近 30 天）或组内排序 | `groupBy`、`groups`、`sortCompare`                                |
| 按接口返回的 `group` 字段做业务分组        | `groupBy` 读取 `item.custom?.group` + `groups`                    |
| 在标题旁加图标、状态标签或副标题              | `renderTitle={(item, defaultTitle) => ...}`                     |
| 包裹或替换整条会话行                    | `renderItem={(item, defaultNode) => ...}`                       |
| 监听选中会话事件                      | `onSelect={(item) => ...}`                                      |
| 自定义无会话／搜索无结果时的空态              | `empty`                                                         |

### 控制搜索、归档和菜单操作 \{#搜索归档和菜单操作}


搜索和行操作菜单通过 `options` 配置，默认开启；已归档会话区域默认隐藏，只有显式设置 `archive.list: true` 才显示。也可传 `options={false}` 变成纯展示切换列表。加载方式使用独立组件属性：

```tsx
<CanonicalConversationThreadList loadMoreMode="scroll" />
```

省略 `loadMoreMode` 即为手动加载；不需要把它放进 `options`。

```tsx
<Implementation
  {...props}
  options={{
    archive: false, // 关闭归档区，同时隐藏菜单中的「归档 / 取消归档」
    delete: false,  // 隐藏「删除」菜单项；search 与 rename 保持默认开启
  }}
/>
```

需要更细粒度的配置时，`search`、`archive` 和 `rename` 也支持传配置对象：

```tsx
<Implementation
  {...props}
  options={{
    search: { placeholder: '按标题搜索历史会话' },
    rename: { maxLength: 50 }, // 限制重命名输入长度
    archive: { list: true, archive: false, unarchive: true }, // 仅允许查看并恢复历史归档，禁止新归档
  }}
/>
```

- `options={false}` 会一次性隐藏搜索框、归档区和所有行操作菜单，并取消搜索过滤。
- 界面开关仅控制展示与入口，不能替代后端接口的权限校验。

### 扩展或调整行操作菜单 \{#扩展行操作菜单}

通过 `menu={(defaultItems, item) => ...}` 拿到当前行的内置默认菜单项数组和会话摘要 `item`，返回最终展示的菜单项列表——可自由追加自定义项、调整顺序、改写文案图标，或针对特定会话返回 `[]` 隐藏菜单按钮：

```tsx
import { PinIcon, Share2Icon } from 'lucide-react';

<Implementation
  {...props}
  menu={(defaultItems, item) => {
    const pinItem = {
      key: 'pin',
      label: item.custom?.pinned ? '取消置顶' : '置顶',
      icon: <PinIcon aria-hidden className="size-4" />,
      onClick: (target) => togglePin(target.id),
    };
    const shareItem = {
      key: 'share',
      label: '分享链接',
      icon: <Share2Icon aria-hidden className="size-4" />,
      onClick: (target) => shareConversation(target.id),
    };
    const deleteItem = defaultItems.find((entry) => entry.key === 'delete');
    const others = defaultItems.filter((entry) => entry.key !== 'delete');
    return deleteItem ? [pinItem, shareItem, ...others, deleteItem] : [pinItem, shareItem, ...others];
  }}
/>
```

- 内置项的 `key` 固定为 `'rename'`、`'archive'`、`'unarchive'`、`'delete'`，每项已绑定好默认 `icon`、`label`、`danger` 和 `onClick`，直接保留即可复用内置逻辑。
- 返回空数组 `[]` 时，该行会自动隐藏右侧 `...` 触发按钮。

### 自定义时间分组与排序 \{#自定义时间分组与业务分组}


只调整分组或排序规则时，直接给现有列表组件传入 `groupBy`、`groups` 和可选的 `sortCompare`，原有搜索、分页重试、归档、会话操作和侧栏导航都会自动保留。

下面示例将默认分组改为「今天 / 过去 7 天 / 过去 30 天 / 更早」，并让每组按最近更新时间倒序排列（在 `plugins/conversation-thread-list/index.tsx` 中添加规则函数并传给现有列表组件）：

```tsx fold height=220
import type { ComponentProps } from 'react';
import {
  ConversationThreadListPlugin as Implementation,
} from '@za38.03/agent-ui-plugins/conversation-thread-list';
import { useLocale, type ConversationThreadListOptions } from '@za38.03/agent-ui-plugins';

const groupRecentHistory: NonNullable<ConversationThreadListOptions['groupBy']> = (
  item,
  { now },
) => {
  const time = item.lastMessageAt?.getTime();
  // 本地新会话、缺少或无效日期的记录归入「今天」
  if (time === undefined || !Number.isFinite(time)) return 'today';
  const dayStart = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  if (time >= dayStart(0)) return 'today';
  if (time >= dayStart(6)) return '7days';
  if (time >= dayStart(29)) return '30days';
  return 'earlier';
};

// 可选：每组内最近更新的排在前面；缺少日期的记录排在最前
const newestFirst: NonNullable<ConversationThreadListOptions['sortCompare']> = (a, b) => {
  const timeOf = (item: typeof a) => {
    const time = item.lastMessageAt?.getTime();
    return time !== undefined && Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
  };
  return timeOf(b) - timeOf(a);
};

export function RecentHistoryList(props: ComponentProps<typeof Implementation>) {
  const labels = useLocale('threadList');

  return (
    <Implementation
      {...props}
      groupBy={groupRecentHistory}
      groups={[
        { id: 'today', label: labels.today },
        { id: '7days', label: labels.last7Days },
        { id: '30days', label: labels.last30Days },
        { id: 'earlier', label: labels.earlier },
      ]}
      sortCompare={newestFirst}
    />
  );
}
```

- **日期边界**：按浏览器当地自然日计算，跨零点自动重新分组。今天单独一组；过去 7 天包含今天之前的 6 个自然日；过去 30 天包含第 8～30 天；其余归入更早。
- **标题与顺序**：`groups` 决定组的排列顺序和显示标题，空组不显示；未列出的组会追加在末尾并以组 ID 作为标题，因此用户可见的组应提供本地化标题（可通过 `locales.threadList` 覆盖中英文文案）。
- **只换分组不改排序**：省略 `sortCompare` 即可继续保留接口返回顺序。
- **分页与归档**：分组与排序只处理已加载会话，加载更多的新记录自动归入对应组，不改变会话 ID 或任何接口调用。`groupBy` 只作用于普通会话，`sortCompare` 同时作用于普通分组和归档区。

### 按接口字段做业务分组 \{#按接口字段做业务分组}

数据源 `list()` 返回的 `updatedAt` 会转换为 `item.lastMessageAt`，`group` 字段保存在 `item.custom.group`。接口返回 `group` 时**不会**自动触发业务分组，在现有列表组件上传入 `groupBy` 和 `groups` 即可启用：

```tsx
<Implementation
  {...props}
  groupBy={(item) => (typeof item.custom?.group === 'string' ? item.custom.group : 'other')}
  groups={[
    { id: 'work', label: messages.work },
    { id: 'study', label: messages.study },
    { id: 'other', label: messages.other },
  ]}
/>
```

分组 ID 属于稳定标识，不需要翻译；`label` 建议从项目统一语言层读取（见[语言与文案](/development/localization.md)）。

### 自定义标题区与列表项 \{#自定义列表项外观}

- **仅在标题旁加图标、标签或副标题**时，优先用 `renderTitle`——无需处理点击切换、运行中动画、行内重命名和右侧菜单：

```tsx
<Implementation
  {...props}
  renderTitle={(item, defaultTitle) => (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      {item.custom?.pinned ? <PinIcon aria-hidden className="size-3.5 shrink-0" /> : null}
      {defaultTitle}
    </span>
  )}
/>
```

- **需要包裹整行（如加外层容器、Tooltip 或自定义样式）**&#x65F6;，使用 `renderItem`，直接拿到当前会话信息 `item` 和默认行节点 `defaultNode`：

```tsx
<Implementation
  {...props}
  renderItem={(item, defaultNode) => (
    <div className="project-thread-row" data-thread-group={String(item.custom?.group ?? '')}>
      {defaultNode}
    </div>
  )}
/>
```

- **自定义空状态**时，通过 `empty` 区分「暂无会话」和「搜索无结果」：

```tsx
<Implementation
  {...props}
  empty={({ isSearching }) => (
    <span>{isSearching ? '没有匹配的会话' : '还没有历史会话，发送第一条消息开始吧'}</span>
  )}
/>
```

***

## 属性与 API



### 组件属性 \{#api}

以下属性设置在 `<Implementation>`（`plugins/conversation-thread-list/index.tsx` 默认导入）或 `<CanonicalConversationThreadList>` 上。组件根元素继承 `<aside>` 原生属性（除 `children` 和 `onSelect`）。

#### 常用定制属性

| 属性              | 类型                                                                                                                                          | 默认值与用途                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `options?`      | [`ConversationThreadListControlOptions`](#conversationthreadlistitemactions)                                                                | 默认开启搜索及行操作菜单，归档区默认隐藏；设为 `false` 关闭搜索和全部行操作菜单，或传局部配置对象，见下表                       |
| `loadMoreMode?` | `'manual' \| 'scroll'`                                                                                                                      | 默认 `'manual'`：点击按钮加载；`'scroll'`：列表内触底自动加载，不显示「加载更多」按钮；折叠／展开后等待下一次向下滚动再加载，失败后可重试 |
| `groupBy?`      | `(item: ConversationThreadListEntry, context: { now: Date }) => string`                                                                     | 自定义普通会话分组并返回稳定组 ID；省略时使用今天／昨天／更早，`now` 为当地当日零点且跨日自动刷新                           |
| `groups?`       | `readonly { id: string; label: string }[]`                                                                                                  | 指定分组顺序与本地化标题；未声明的组按首次出现顺序追加，默认以组 ID 为标题                                         |
| `sortCompare?`  | `(a: ConversationThreadListEntry, b: ConversationThreadListEntry) => number`                                                                | 组内及归档区排序（负数表示 `a` 在前，返回 `0` 或 `NaN` 保持相对顺序）；省略保留原顺序                             |
| `menu?`         | `(defaultItems: readonly ConversationThreadListMenuItem[], item: ConversationThreadListEntry) => readonly ConversationThreadListMenuItem[]` | 自定义行操作菜单；接收内置默认项和当前会话摘要，返回最终展示的菜单项数组（返回 `[]` 时隐藏菜单按钮）                           |
| `renderTitle?`  | `(item: ConversationThreadListEntry, defaultTitle: ReactNode) => ReactNode`                                                                 | 自定义行内标题区域，保留点击切换、运行态标记、行内重命名和右侧菜单                                               |
| `renderItem?`   | `(item: ConversationThreadListEntry, defaultNode: ReactNode) => ReactNode`                                                                  | 包裹或替换整条会话行                                                                      |
| `onSelect?`     | `(item: ConversationThreadListEntry) => void`                                                                                               | 点击选中某条会话时的回调（窄屏侧栏自动收起仍会保留）                                                      |
| `empty?`        | `ReactNode \| ((context: { readonly isSearching: boolean }) => ReactNode)`                                                                  | 自定义无会话或搜索无结果时的空状态                                                               |

#### `options` 配置项 \{#conversationthreadlistitemactions}

`options` 支持 `boolean` 或局部配置对象。搜索和行操作菜单默认开启，归档区的 `list` 默认关闭：

| 字段         | 类型                                                                                                            | 默认值与用途                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `search?`  | `boolean \| Partial<Omit<ComponentProps<typeof ConversationThreadListSearch>, 'children' \| 'defaultValue'>>` | 默认 `true`；设为 `false` 隐藏搜索框并取消搜索过滤；传对象可透传搜索框属性（如 `placeholder`、`aria-label`、受控 `value`） |
| `archive?` | `boolean \| { list?: boolean; archive?: boolean; unarchive?: boolean }`                                       | 归档／取消归档菜单默认开启，归档区默认隐藏；设为 `false` 关闭相关菜单及归档区；应用明确需要显示归档区时可设置 `{ list: true }`           |
| `rename?`  | `boolean \| { maxLength?: number }`                                                                           | 默认 `true`；`false` 隐藏「重命名」；对象开启重命名并将 `maxLength` 透传给输入框，省略时不限制长度                        |
| `delete?`  | `boolean`                                                                                                     | 默认 `true`；是否显示行菜单中的「删除」                                                                |

`ConversationThreadListItem` 的 `options.rename` 同样支持上述写法；未传条目 `options` 时继承列表配置。`maxLength` 沿用原生输入框的 UTF-16 长度计算，不会自动截断已有标题。

列表项的按钮文案和无障碍提示统一在 `locales.threadList` 中覆盖，修改时需保持 `en-US` 与 `zh-CN` 对应。

#### `ConversationThreadListMenuItem`

| 字段          | 类型                                                             | 说明                                                        |
| ----------- | -------------------------------------------------------------- | --------------------------------------------------------- |
| `key`       | `string`                                                       | 唯一标识；内置项为 `'rename'`、`'archive'`、`'unarchive'`、`'delete'` |
| `label`     | `ReactNode`                                                    | 菜单项文案或节点                                                  |
| `icon?`     | `ReactNode`                                                    | 菜单项前置图标                                                   |
| `danger?`   | `boolean`                                                      | 是否以危险操作样式高亮（内置 `'delete'` 默认 `true`）                      |
| `disabled?` | `boolean`                                                      | 是否禁用点击                                                    |
| `onClick?`  | `(item: ConversationThreadListEntry) => void \| Promise<void>` | 点击该菜单项时的回调                                                |

#### 宿主桥接属性（生成项目已自动接入）

以下属性由生成项目的 `plugins/conversation-thread-list/index.tsx` 从会话服务和运行时读取并传入，日常定制保留即可，无需手动修改：

| 属性                  | 类型                                                      | 说明                          |
| ------------------- | ------------------------------------------------------- | --------------------------- |
| `snapshot?`         | 见下方字段说明                                                 | 会话列表与详情状态快照；单独使用组件时默认为 `{}` |
| `serviceAvailable?` | `boolean`                                               | 会话服务是否可用；单独使用组件时默认为 `false` |
| `onRefresh?`        | `() => void \| Promise<void>`                           | 列表加载失败后的重试回调                |
| `theme?`            | [`AgentUITheme`](/plugins/theme-switch.md#agentuitheme) | 当前主题；单独使用组件时默认为 `'light'`   |

`snapshot` 包含以下可选字段（类型均为 `string`）：`activeConversationId`（当前会话 ID）、`listStatus`、`detailStatus`（加载状态）、`listError`、`loadMoreError`、`detailError`、`detailErrorConversationId`（错误信息与对应会话）。

### Hook \{#hook}

| Hook                              | 签名与返回                                                                        | 用途                                                                                                                                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useConversationThreadListGroups` | `(searchQuery = '', options = {}) => { threadIds, filteredIndices, groups }` | 获取搜索过滤和分组后的索引结果。`options` 支持同名 `groupBy`、`groups`、`sortCompare`；每项数据 `ConversationThreadListEntry` 包含只读 `id`、`title?`、`status?`、`lastMessageAt?`、`custom?`、`isActive?`、`isRunning?`；每组结构为 `{ id, label, indices }` |
| `useSidebarNavigation`            | `() => () => void`                                                           | 返回侧栏导航通知函数，供自定义列表项在选中会话后收起窄屏侧栏                                                                                                                                                                                     |

项目级的会话状态与操作 Hook `useConversations()` 见[会话服务](/plugins/conversation-service.md#hook)。

## 常见问题

### 默认历史列表按什么分组？ \{#默认历史列表按什么分组}

默认根据后端返回的会话时间，按浏览器本地日期归入「今天 / 昨天 / 更早」三组，组内保留接口返回顺序；没有有效日期的记录（如本地新会话）排在「今天」组最前。若所有可见会话都没有日期，则不显示分组标题。

### 接口返回 `group` 后，默认列表会自动分组吗？ \{#接口返回-group-后默认列表会自动分组吗}

不会。`group` 只会被保存到 `item.custom.group`，默认日期分组不读取它。需要显式传入 `groupBy` 和 `groups` 才会启用业务分组，见[按接口字段做业务分组](#按接口字段做业务分组)。

### 可以在 `AppUIModel` 里直接配置 `groupBy` 或 `options` 吗？ \{#可以直接传-groupby-或修改-appuimodel-吗}

不可以。`AppUIModel`（`app-ui.json`）只负责布局与插件实例组合，不存放回调函数或组件属性；分组规则、菜单扩展和功能开关直接写在 `plugins/conversation-thread-list/index.tsx` 中即可。

### 最终用户能创建分组、把会话移入分组吗？ \{#最终用户能创建分组把会话移入分组吗}

内置的 `groupBy`／`groups` 仅提供读取和展示分组的能力。如果需要用户交互式创建、重命名或移动分组，还需由项目自行实现对应的交互界面和业务持久化接口。
