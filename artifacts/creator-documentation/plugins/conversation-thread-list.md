# 会话列表（conversation-thread-list）

## 功能与效果


![会话列表界面](/images/plugins/conversation-thread-list.png)

在侧栏搜索、切换和管理历史会话，默认按时间分组，底部可展开已归档会话。

展示历史会话列表，内置标题搜索、时间分组、分页加载、已归档会话区以及重命名／归档／删除等操作。所在侧栏 Panel 手动收起时，列表隐藏但保持挂载，重新展开后恢复列表位置与搜索条件。

## 数据来源与显示条件



- **历史与操作接口**：按[历史服务接入](/development/history-backend.md)配置列表和详情接口；重命名、归档与取消归档通过业务接口执行（缺失或失败时会提示错误），请求约定见[会话管理接口](/development/history-backend.md#重命名归档与取消归档)。已归档记录显示在「已归档会话」区，可在该区域取消归档。
- **分页与加载更多**：数据源返回分页游标时，仅在用户点击「加载更多」后请求下一页，滚动或收起侧栏不会自动触发。`nextCursor` 为 `null` 时隐藏按钮；加载失败会保留现有列表和游标，点击重试继续请求同一页。
- **搜索与默认分组**：搜索实时过滤已加载会话（含归档区）。未传自定义规则时，按浏览器本地日期分为「今天 / 昨天 / 更早」，组内保留接口返回顺序，未带有效日期的本地新会话排在「今天」组最前，加载更多的记录自动归入对应日期组。
- **新建会话入口**：新建会话按钮由[功能菜单（navigation-menu）](/plugins/navigation-menu.md)提供，会话列表只负责展示和管理已有会话。

## 常见定制





以下定制均在生成项目 `sourceRoot` 下的 `plugins/conversation-thread-list/index.tsx` 中完成，**无需接管源码**。

工作台项目在该文件中渲染 `<Implementation>`，悬浮助手／嵌入式项目在弹窗中渲染 `<CanonicalConversationThreadList>`。修改时请**保留文件中原有的 `snapshot`、`serviceAvailable`、`onRefresh`、`theme`、`runStatus` 和 `itemProps.onNavigate` 等属性**，并将新增属性放在 `{...props}` 之后，避免被展开属性覆盖。

| 想调整什么                         | 配置方式                                             |
| ----------------------------- | ------------------------------------------------ |
| 隐藏搜索框、隐藏归档区、精简操作菜单            | `showSearch`、`showArchived`、`itemProps.actions`  |
| 自定义时间分段（如近 7 天 / 近 30 天）或组内排序 | `groupBy`、`groups`、`sortCompare`                 |
| 按接口返回的 `group` 字段做业务分组        | `groupBy` 读取 `item.custom?.group` + `groups`     |
| 自定义单个会话行的样式或附加内容              | `components={{ ThreadListItem }}`                |
| 完全自定义整张列表的分组布局                | `renderList` + `useConversationThreadListGroups` |

### 控制搜索、归档和菜单操作 \{#搜索归档和菜单操作}


在 `plugins/conversation-thread-list/index.tsx` 的列表组件上设置开关。下面示例保留搜索、隐藏归档区，并只在菜单中显示「重命名」和「删除」：

```tsx
<Implementation
  {...props}
  showSearch={true}
  showArchived={false}
  itemProps={{
    ...props.itemProps,
    // 原文件若已配置 onNavigate，请保留在同一个 itemProps 对象中
    actions: { rename: true, delete: true },
  }}
/>
```

- `itemProps.actions` 是**完整开关对象**：省略时显示全部默认操作；一旦传入对象，只显示值为 `true` 的项（可选键：`rename`、`archive`、`unarchive`、`delete`），传入 `{}` 则隐藏全部菜单项。
- 界面开关仅控制菜单可见性，不能替代后端接口的权限校验。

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

### 自定义列表项外观 \{#自定义列表项外观}

只想调整单行样式、增加业务标签或处理禁用态时，传入 `components={{ ThreadListItem }}`，继续复用内置的搜索、分组、分页和归档区：

```tsx fold height=200
import type { ComponentProps } from 'react';
import {
  ConversationThreadListPlugin as Implementation,
} from '@za38.03/agent-ui-plugins/conversation-thread-list';
import {
  ConversationThreadListItem,
  useConversation,
  useSidebarNavigation,
} from '@za38.03/agent-ui-plugins';

function ProjectThreadItem() {
  const onNavigate = useSidebarNavigation();
  const disabled = useConversation((s) => s.threadListItem.custom?.agentUiDisabled === true);

  return (
    <div
      className="project-thread-row"
      aria-disabled={disabled || undefined}
      inert={disabled || undefined}
    >
      <ConversationThreadListItem onNavigate={onNavigate} />
    </div>
  );
}

export function CustomItemThreadList(props: ComponentProps<typeof Implementation>) {
  return (
    <Implementation
      {...props}
      components={{ ...props.components, ThreadListItem: ProjectThreadItem }}
    />
  );
}
```

内部嵌套 `<ConversationThreadListItem>` 可以完整保留切换会话、运行态标记、重命名、归档和删除能力；传给它的 `onNavigate` 能让窄屏侧栏在选中会话后自动收起。如果项目限制过菜单项，也一并将 `actions` 传给 `<ConversationThreadListItem>`。

### 自定义整张列表布局 \{#自定义排列与列表项}

只有当 `groupBy` 与 `components` 无法满足结构需求（例如需要自定义分组容器 DOM）时，再通过 `renderList` 接管列表主体。外层的列表／详情错误提示与重试按钮仍会自动保留。

```tsx fold height=220
import {
  ConversationThreadListRoot,
  ConversationThreadListItem,
  ConversationThreadListItemByIndex,
  useConversationThreadListGroups,
  useConversation,
  useSidebarNavigation,
  useLocale,
} from '@za38.03/agent-ui-plugins';

function ProjectThreadItem() {
  const onNavigate = useSidebarNavigation();
  return (
    <div className="project-thread-row">
      <ConversationThreadListItem onNavigate={onNavigate} />
    </div>
  );
}

export function ProjectThreadGroups({ query }: { query: string }) {
  const { threadIds, filteredIndices, groups } = useConversationThreadListGroups(query);
  const archivedIds = useConversation((s) => s.threads.archivedThreadIds);
  const loading = useConversation((s) => s.threads.isLoading);
  const labels = useLocale('threadList');

  const renderItem = (index: number) => (
    <ConversationThreadListItemByIndex
      key={threadIds[index]}
      index={index}
      components={{ ThreadListItem: ProjectThreadItem }}
    />
  );

  if (loading) return <p role="status">{labels.loading}</p>;
  if (!filteredIndices.length && !archivedIds.length) return <p>{labels.empty}</p>;

  return (
    <ConversationThreadListRoot>
      {groups
        ? groups.map((group) => (
            <section key={group.id}>
              <h3>{group.label}</h3>
              {group.indices.map(renderItem)}
            </section>
          ))
        : filteredIndices.map(renderItem)}

      {archivedIds.length > 0 && (
        <details>
          <summary>{labels.archived}</summary>
          {archivedIds.map((id, index) => (
            <ConversationThreadListItemByIndex
              key={id}
              index={index}
              archived
              components={{ ThreadListItem: ProjectThreadItem }}
            />
          ))}
        </details>
      )}
    </ConversationThreadListRoot>
  );
}
```

在列表组件上通过 `renderList={() => <ProjectThreadGroups query={query} />}` 接入（不搜索时 `query` 传 `''`）。使用时注意三点：

- **不要混用索引**：`group.indices` 和 `filteredIndices` 对应 `threadIds` 的原始索引；归档项的 `index` 对应 `archivedThreadIds` 且必须传 `archived`。如果归档区也需要搜索，先按标题过滤 `{ id, index }` 并保留原始 `index`。
- **自行保留分页入口**：用 `renderList` 替换整张列表后，默认「加载更多」按钮不再自动渲染，有分页需求时需自行提供触发入口。
- **结合已有规则**：`renderList(defaultList)` 收到的 `defaultList` 已应用当前传入的 `groupBy`、`groups` 和 `sortCompare`。

***

## 属性与 API



### 组件属性 \{#api}

以下属性设置在 `<Implementation>`（`plugins/conversation-thread-list/index.tsx` 默认导入）或 `<CanonicalConversationThreadList>` 上。组件根元素继承 `<aside>` 原生属性。

#### 常用定制属性

| 属性               | 类型                                                                                                 | 默认值与用途                                                |
| ---------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `showSearch?`    | `boolean`                                                                                          | 默认 `true`；设为 `false` 时隐藏搜索框并取消搜索过滤                    |
| `showArchived?`  | `boolean`                                                                                          | 默认 `true`；是否展示「已归档会话」区                                |
| `searchProps?`   | `Partial<Omit<ComponentProps<typeof ConversationThreadListSearch>, 'children' \| 'defaultValue'>>` | 透传给搜索框组件的属性                                           |
| `itemProps?`     | `ConversationThreadListItemProps`                                                                  | 列表项配置（`onNavigate`、`actions`），见下表                     |
| `components?`    | `{ ThreadListItem?: ComponentType }`                                                               | 替换单个列表项组件                                             |
| `groupBy?`       | `(item: ConversationThreadListEntry, context: { now: Date }) => string`                            | 自定义普通会话分组并返回稳定组 ID；省略时使用今天／昨天／更早，`now` 为当地当日零点且跨日自动刷新 |
| `groups?`        | `readonly { id: string; label: string }[]`                                                         | 指定分组顺序与本地化标题；未声明的组按首次出现顺序追加，默认以组 ID 为标题               |
| `sortCompare?`   | `(a: ConversationThreadListEntry, b: ConversationThreadListEntry) => number`                       | 组内及归档区排序（负数表示 `a` 在前，返回 `0` 或 `NaN` 保持相对顺序）；省略保留原顺序   |
| `renderList?`    | `(defaultList: ReactNode) => ReactNode`                                                            | 替换列表主体；外层错误提示与重试按钮保留                                  |
| `headerActions?` | `ReactNode`                                                                                        | 列表顶部操作区                                               |

#### 宿主桥接属性（生成项目已自动接入）

以下属性由生成项目的 `plugins/conversation-thread-list/index.tsx` 从会话服务和运行时读取并传入，日常定制保留即可，无需手动修改：

| 属性                  | 类型                                                      | 说明                          |
| ------------------- | ------------------------------------------------------- | --------------------------- |
| `snapshot?`         | 见下方字段说明                                                 | 会话列表与详情状态快照；单独使用组件时默认为 `{}` |
| `serviceAvailable?` | `boolean`                                               | 会话服务是否可用；单独使用组件时默认为 `false` |
| `onRefresh?`        | `() => void \| Promise<void>`                           | 列表加载失败后的重试回调                |
| `theme?`            | [`AgentUITheme`](/plugins/theme-switch.md#agentuitheme) | 当前主题；单独使用组件时默认为 `'light'`   |
| `runStatus?`        | `string`                                                | 当前运行状态，用于标记正在运行的会话          |

`snapshot` 包含以下可选字段（类型均为 `string`）：`activeConversationId`（当前会话 ID）、`listStatus`、`detailStatus`（加载状态）、`listError`、`loadMoreError`、`detailError`、`detailErrorConversationId`（错误信息与对应会话）。

#### itemProps 与操作开关 \{#conversationthreadlistitemactions}

| 字段            | 类型                                  | 用途                                                                  |
| ------------- | ----------------------------------- | ------------------------------------------------------------------- |
| `onNavigate?` | `() => void`                        | 点击切换会话后的导航回调（如收起窄屏侧栏或切回聊天视图）                                        |
| `actions?`    | `ConversationThreadListItemActions` | 菜单项可见性配置，可选键为 `rename`、`archive`、`unarchive`、`delete`（均为 `boolean`） |

`actions` 省略时保留全部默认操作；传入对象后仅显示值为 `true` 的项。列表项的按钮文案和无障碍提示统一在 `locales.threadList` 中覆盖，修改时需保持 `en-US` 与 `zh-CN` 对应。

### Hook \{#hook}

| Hook                              | 签名与返回                                                                        | 用途                                                                                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useConversationThreadListGroups` | `(searchQuery = '', options = {}) => { threadIds, filteredIndices, groups }` | 获取搜索过滤和分组后的索引结果。`options` 支持同名 `groupBy`、`groups`、`sortCompare`；每项数据 `ConversationThreadListEntry` 包含只读 `id`、`title?`、`lastMessageAt?`、`custom?`（仅列表摘要，不含历史消息）；每组结构为 `{ id, label, indices }` |
| `useSidebarNavigation`            | `() => () => void`                                                           | 返回侧栏导航通知函数，供自定义列表项在选中会话后收起窄屏侧栏                                                                                                                                                                |

项目级的会话状态与操作 Hook `useConversations()` 见[会话服务](/plugins/conversation-service.md#hook)。

## 常见问题

### 默认历史列表按什么分组？ \{#默认历史列表按什么分组}

默认根据后端返回的会话时间，按浏览器本地日期归入「今天 / 昨天 / 更早」三组，组内保留接口返回顺序；没有有效日期的记录（如本地新会话）排在「今天」组最前。若所有可见会话都没有日期，则不显示分组标题。

### 接口返回 `group` 后，默认列表会自动分组吗？ \{#接口返回-group-后默认列表会自动分组吗}

不会。`group` 只会被保存到 `item.custom.group`，默认日期分组不读取它。需要显式传入 `groupBy` 和 `groups` 才会启用业务分组，见[按接口字段做业务分组](#按接口字段做业务分组)。

### 可以在 `AppUIModel` 里直接配置 `groupBy` 或 `itemProps` 吗？ \{#可以直接传-groupby-或修改-appuimodel-吗}

不可以。`AppUIModel`（`app-ui.json`）只负责布局与插件实例组合，不存放回调函数或组件属性；分组规则和菜单开关直接写在 `plugins/conversation-thread-list/index.tsx` 中即可。

### 最终用户能创建分组、把会话移入分组吗？ \{#最终用户能创建分组把会话移入分组吗}

内置的 `groupBy`／`groups` 仅提供读取和展示分组的能力。如果需要用户交互式创建、重命名或移动分组，还需由项目自行实现对应的交互界面和业务持久化接口。
