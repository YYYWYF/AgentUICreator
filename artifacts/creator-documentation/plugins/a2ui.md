# A2UI 交互卡片（a2ui）

## 功能与效果

<figure className="plugin-preview">

![订单确认卡片显示产品、席位数、总价以及取消和确认按钮](/images/plugins/a2ui-order.png)

<figcaption>在「A2UI 交互卡片」示例中，用户可以确认或取消订单。操作结果会显示在当前对话的下一条回复中。</figcaption>
</figure>

`a2ui` 根据 Agent 服务返回的界面描述，在消息里展示卡片、表单和按钮。三个模板默认都未启用。首次接入见[用 A2UI 展示交互卡片](/development/a2ui.md)。

### 组合内容与输入控件

一张卡片对应一个 Surface。服务端可以用 `Card`、`Row`、`Column` 等容器排列内容，用 `Text` 展示文字、`Tabs` 切换内容，用 `Button` 提交操作。`TextField`、`CheckBox`、`ChoicePicker`、`DateTimeInput`、`Slider` 可以绑定卡片里的数据。

用户修改输入后，按钮按 `action.context` 中声明的路径取值。服务端决定要回传哪些字段。只切换标签页不会发出业务请求。

### 什么时候可以提交

| 卡片状态                               | 用户可以做什么                  |
| ---------------------------------- | ------------------------ |
| 当前回复已成功结束，会话空闲且允许发送                | 操作本轮实时收到的卡片。提交期间不能重复提交   |
| 正在回复、加载历史，或有待回答的问题、待处理的审批          | 可以查看卡片，不能通过卡片跳过当前步骤      |
| 提交请求失败或取消                          | 如果原卡仍是可操作的当前卡片，会话空闲后可以重试 |
| 已进入后续回复，或从历史恢复卡片                   | 查看原内容，不能再次提交旧操作          |
| 设置了 `readOnly`，或当前 Runtime 不支持动作回传 | 只读展示，仍可切换标签页查看内容         |

要在[历史会话](/development/history-backend.md)中还原用户提交的内容，后端需保存卡片结构和提交成功后的字段值，并在查询时通过 `artifact.a2ui` 返回。完整示例见[在历史会话中回显已提交的表单](/development/a2ui.md#历史会话回显)。

## 接入 A2UI 活动快照 \{#显示条件与数据来源}

后端接入见[完整 SSE 响应](/development/a2ui.md#后端返回格式)和[模型提示词](/development/a2ui.md#模型提示词)。下面是只含一个确认按钮的最小示例。每行是一个 AG-UI 事件，发送时使用[共用的 SSE 格式](/plugins/ag-ui-data.md#共用的-sse-格式)。`threadId` 和 `runId` 取自当前请求。

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-1"}
{"type":"ACTIVITY_SNAPSHOT","messageId":"order-1","activityType":"a2ui-surface","replace":true,"content":{"a2ui_operations":[{"version":"v0.9","createSurface":{"surfaceId":"order"}},{"version":"v0.9","updateComponents":{"surfaceId":"order","components":[{"id":"root","component":"Card","title":"确认订单","child":"confirm"},{"id":"confirm","component":"Button","label":"确认","action":{"name":"confirm_order"}}]}}]}}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-1","outcome":{"type":"success"}}
```

- `messageId` 标识这条活动消息。`activityType` 填 `a2ui-surface`，`content.a2ui_operations` 是操作数组。
- `surfaceId` 标识操作针对的界面。上例中 `order` 对应一张卡片，`root.child` 指向按钮 `confirm`。多个子节点用 `children` 数组按顺序引用。
- 点击「确认」后，下一次请求的 `forwardedProps.a2uiAction.userAction` 包含 `name: "confirm_order"`、`surfaceId: "order"`、`sourceComponentId: "confirm"` 和时间戳。携带输入值的格式见[表单提交示例](/development/a2ui.md)。
- 本轮以 `RUN_ERROR` 结束或被取消时，未完成回复中的新卡片不能提交。卡片没有出现时，先核对插件是否启用、操作数组是否完整、容器引用的组件 ID 是否存在。

如果项目已有 `present` 工具卡片，可以继续使用。A2UI 单独匹配工具名为 `present`、`toolCallId` 为 `a2ui:<surfaceId>` 且 `artifact.a2ui` 中包含对应操作的消息。实时接入时发送上面的活动快照即可，前端会完成转换。

## 使用自己的 React 组件

在项目的 `src/agent-ui/plugins/a2ui/index.tsx` 设置 `components`。用标准名称替换内置组件，用新名称注册业务组件。两种方式可以写在同一张组件表里。保留项目入口收到的 `props`，这样卡片仍能读取原消息和提交操作。

A2UI 暂不开放源码接管。下方示例使用官方 npm 实现。已接管的项目请保留现有的 `./source/index` 导入，按本地实现支持的属性定制。如需新版组件接口，可在更新中心[同步实现源码](/updates/release-notes.md#已接管源码的插件)。

### 替换标准组件 \{#standard-overrides}

下面的项目把输入框和按钮换成自己的 React 组件，在默认卡片外再包一层。服务端仍然发送 `TextField`、`Button` 和 `Card`，其他组件沿用内置实现。

```tsx
import {
  A2uiPlugin as Implementation,
  type A2uiComponents,
  type A2uiPluginProps,
  type A2uiStandardProps,
} from '@za38.03/agent-ui-plugins/a2ui';

function MyInput(props: A2uiStandardProps['TextField']) {
  if (props.multiline || props.inputType) return props.defaultElement;
  return (
    <label>
      {props.label}
      <input
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={event => props.onChange(event.currentTarget.value)}
      />
    </label>
  );
}

const components = {
  TextField: MyInput,
  Button: ({ label, children, disabled, onClick }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {label}{children}
    </button>
  ),
  Card: ({ defaultElement }) => <article>{defaultElement}</article>,
} satisfies A2uiComponents;

export function A2uiPlugin(props: A2uiPluginProps) {
  return <Implementation {...props} components={components} />;
}
```

组件表放在组件函数外，避免每次渲染时重新创建组件。只需要加外框或图标时，直接渲染 `defaultElement` 可以保留原组件的交互。自己排列容器时，用 `children` 显示子节点。

| 标准名称                                | 替换时使用的属性                                                             |
| ----------------------------------- | -------------------------------------------------------------------- |
| `Button`                            | 显示 `label` 和 `children`，转发 `disabled` 和 `onClick`。按钮只提交当前节点声明的动作     |
| `TextField`、`DateTimeInput`         | 用 `value` 显示字符串，调用 `onChange(新值)`。日期和时间保留原数据格式                       |
| `CheckBox`、`Slider`                 | 复选框读取 `checked` 并传布尔值，滑块读取 `value` 并传数字                              |
| `ChoicePicker`                      | 从 `options` 读取选项。根据 `multiple` 区分单选字符串和多选字符串数组                       |
| `Text`、`Image`、`Icon`、`Divider`     | 用 `text` 和 `variant` 区分正文、标题和说明。图片、图标和分隔线的属性见对应的 `A2uiStandardProps` |
| `Card`、`Row`、`Column`、`List`、`Tabs` | 渲染 `children`，或用 `defaultElement` 保留原布局、列表及标签切换行为                    |

输入控件都要转发 `disabled`。把控件的新值传给 `onChange`，不要直接传 DOM 事件。绑定了数据路径的控件会更新卡片数据，提交字段仍由 `action.context` 决定。**只替换标准组件不会让表单变成只读。**

### 增加业务组件

下面的 `OrderStatus` 显示订单状态。只有当前节点允许提交时，按钮才可用。按钮文字和状态文字由服务端提供。

```tsx
import {
  A2uiPlugin as Implementation,
  a2uiSchema,
  defineA2uiComponent,
  type A2uiPluginProps,
} from '@za38.03/agent-ui-plugins/a2ui';

const components = {
  OrderStatus: defineA2uiComponent({
    description: '订单状态和操作按钮',
    properties: a2uiSchema.object({
      status: a2uiSchema.string(),
      label: a2uiSchema.string(),
    }),
    render: ({ status, label }, { submit }) => (
      <section>
        <p>{status}</p>
        <button type="button" disabled={!submit} onClick={submit}>
          {label}
        </button>
      </section>
    ),
  }),
};

export function A2uiPlugin(props: A2uiPluginProps) {
  return <Implementation {...props} components={components} />;
}
```

把上例中 `updateComponents.components` 的内容替换为下面的数组。保留标准根容器，业务节点的 `component` 与注册名 `OrderStatus` 大小写一致。

```json
[
  { "id": "root", "component": "Card", "child": "status" },
  {
    "id": "status",
    "component": "OrderStatus",
    "status": "订单已付款",
    "label": "查看物流",
    "action": { "name": "track_order", "context": { "orderId": "O-1042" } }
  }
]
```

点击「查看物流」后，服务收到 `track_order`，来源组件为 `status`，订单号在 `userAction.context.orderId` 中。业务字段校验失败时，该节点不显示。请为业务组件选择独立的名称。覆盖标准组件时填写服务端使用的名称，如 `TextField`，内部转换名称 `Input` 不可注册。

**新增业务组件和输入控件同卡时会只读。** 当前版本中，同一个 Surface 同时包含已注册的业务组件和上述五种标准输入控件中的任一种时，整张卡片会显示只读提示。需要输入时，把业务展示和标准表单拆成两个 Surface，表单的输入框和提交按钮放在一起。

## 属性与 API \{#开发-api}

### A2uiPluginProps

`A2uiPlugin` 从 `@za38.03/agent-ui-plugins/a2ui` 导入。项目入口通常只需要设置以下选项。

| 属性                                                                        | 类型                            | 省略时 / 用途                                         |
| ------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------ |
| `components?`                                                             | `A2uiComponents`              | 按 A2UI 名称覆盖标准组件或注册业务组件，未指定的标准组件保留原实现             |
| `readOnly?`                                                               | `boolean`                     | 默认按会话状态决定能否操作。设为 `true` 强制只读，`false` 仍遵守提交条件     |
| `className`、`style`、`id`、`role`、`aria-label`、`aria-describedby`、`onClick` | `UIPluginElementProps` 中的对应属性 | 传给外层 `div`。`onClick` 监听普通点击，业务动作由节点的 `action` 决定 |

`A2uiPluginProps` 还继承 [`ConversationToolCallProps`](/development/frontend-tools.md)。`toolCallId`、`artifact`、`args` 等由会话传入。需要统一只读时，在已有入口返回 `<Implementation {...props} readOnly />` 即可。

### defineA2uiComponent 与 A2uiComponentContext

`defineA2uiComponent` 返回一个 `A2uiComponent`。`A2uiComponents` 的键名对应服务端节点的 `component`，值为该组件的定义。

| 配置                       | 用途                                                                         |
| ------------------------ | -------------------------------------------------------------------------- |
| `description`            | 描述组件用途                                                                     |
| `properties`             | 用同一入口导出的 `a2uiSchema.object(...)` 声明业务字段。`id`、`component` 和 `action` 由插件处理 |
| `render(props, context)` | 接收校验后的字段和可选的 `children`，返回 React 内容。只展示数据时可以省略第二个参数                        |
| `context.action`         | 可选，当前节点声明的动作及来源信息。存在动作时仍需检查 `submit` 是否可用                                  |
| `context.submit`         | 可选的 `() => void`。调用时发送当前节点已声明的动作，不接收自定义参数，也不返回保存结果                         |

标准名称也可以使用 `defineA2uiComponent`。此时 `properties` 校验转换后的展示字段，校验失败会回退到内置组件。通过 `context.defaultElement` 复用原组件，按钮调用 `context.submit`，输入控件使用 `context.disabled` 和 `context.onChange`。直接传 React 组件可获得每种标准控件各自的属性类型。

自定义按钮要像示例一样根据 `submit` 设置禁用状态。`readOnly` 会限制插件的动作回传，组件自行发起的业务请求仍由项目控制。

### 已有项目中的插件定义

默认导出和 `a2uiPlugin` 指向同一份插件定义，已注册 `artifact:present:a2ui`。`A2uiPlugin` 是项目入口使用的组件，`CanonicalA2ui` 使用相同的属性和会话上下文。已启用插件的项目直接修改原入口即可，避免重复注册。
