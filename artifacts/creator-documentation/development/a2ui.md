# 用 A2UI 展示交互卡片

A2UI 用于让 Agent 服务在回复中**动态描述界面**：服务端通过结构化 JSON 指定要展示的组件、数据绑定和按钮动作，前端使用已支持的组件直接渲染成卡片或表单，无需为每种界面单独编写前端页面。

一次完整的交互闭环如下：

1. 后端在 AG-UI 响应流中返回 `ACTIVITY_SNAPSHOT` 事件，前端据此渲染卡片。
2. 用户填写控件并点击按钮后，前端沿用当前会话（`threadId`）自动发起新一轮请求，把动作名和表单数据带回后端。
3. 后端读取并校验提交数据，再返回普通文字或新的 A2UI 卡片作为结果。

## 什么时候用 A2UI

| 需求场景                          | 推荐方案                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| 每次回复展示的字段、布局或按钮需要随内容动态变化      | 使用 **A2UI**，由服务端在回复中返回界面描述                                                           |
| 在对话中途展示前端预先写好的表单，等用户填写后继续当前生成 | 注册 [`human` 工具](/development/frontend-tools.md)，在 `render` 中渲染表单并调用 `addResult()` 提交 |
| 页面结构固定、交互复杂，或需要与宿主页面强耦合       | 编写[自定义插件](/development/create-plugin.md)或普通页面组件                                      |

接入前先明确两个边界：

- **触发方式不限**：A2UI 只是界面描述格式。卡片既可以由模型根据对话动态生成，也可以由后端代码按固定规则直接返回。仅启用插件不会自动显示卡片。
- **校验仍在后端**：A2UI 负责展示和回传用户输入。涉及必填校验、权限判断或业务落库时，仍需由后端服务校验通过后再执行。

## 1. 启用插件并用内置示例体验

各项目模板默认均未启用 `a2ui`。使用内置标准组件时，无需注册前端工具或手写 React 表单：

1. **启用插件**：在 Creator 输入 `/enable a2ui`，选择「A2UI 交互卡片」并确认。
2. **切换示例 Agent**：打开「设置 → 连接 Agent」，选择「使用示例 Agent」。
3. **运行表单示例**：在「示例与回放」中搜索 `a2ui-form-controls`，选择「A2UI 表单输入」，回到对话窗口发送任意消息。
4. **测试填写与提交**：修改表单中的字段并点击「保存」，在新返回的回执卡片中切换到「查看原始提交数据」，即可确认提交值已正确回传。

<figure className="plugin-preview">

![A2UI 表单示例截图，展示文本输入、日期、单选和复选控件](/images/plugins/a2ui-form.png)

<figcaption>内置示例渲染了输入框、日期、单选和复选控件。编辑过程中，数据会先暂存在当前卡片内。</figcaption>
</figure>

<figure className="plugin-preview">

![提交表单后的回执卡片截图，展示服务端返回的确认内容](/images/plugins/a2ui-receipt.png)

<figcaption>点击提交后，示例 Agent 在下一轮回复中返回结果卡片。接入真实服务后，由你的后端负责校验、保存并返回结果。</figcaption>
</figure>

如果只想体验简单的按钮操作回传，可以在[内置场景](/mock/builtin-scenarios.md)中切换到 `a2ui-interactive-order`，发送消息后点击「确认」或「取消」。

## 2. 让后端返回 A2UI 卡片 \{#后端返回格式}

切换到[自己的 Agent 服务](/development/connect-agent.md)后，**仅配置模型提示词是不够的**——模型只负责生成卡片内容，后端还必须将其封装为 AG-UI 的 `ACTIVITY_SNAPSHOT` 事件发给前端。

| 回复类型    | 后端发送的 AG-UI 事件                                                    |
| ------- | ----------------------------------------------------------------- |
| 普通文字    | 沿用 `TEXT_MESSAGE_START`、`TEXT_MESSAGE_CONTENT`、`TEXT_MESSAGE_END` |
| 工具调用    | 沿用原来的[工具调用流程](/plugins/ag-ui-data.md#通用工具事件)                      |
| A2UI 卡片 | 发送 `ACTIVITY_SNAPSHOT`，将操作数组放入 `content.a2ui_operations`          |

### 理解数据结构：外层 AG-UI，内层 A2UI

发送一张卡片时，数据分为两层：

- **外层是 AG-UI 活动快照事件**：`type` 为 `ACTIVITY_SNAPSHOT`，`activityType` 固定为 `a2ui-surface`，卡片操作列表放在 `content.a2ui_operations`。
- **内层是 A2UI v0.9 操作数组**：通常按顺序包含 2 到 3 个操作（均使用同一个 `surfaceId`）：
  1. `createSurface`：声明一张卡片画布。
  2. `updateComponents`：定义组件树，从 `id: "root"` 开始，容器组件通过 `children` 引用子组件 `id`。
  3. `updateDataModel`（表单需要）：提供初始数据模型。输入控件通过 `path` 读写对应路径的值，按钮通过 `action.context` 指定提交时提取哪些路径。

### 最小示例：展示一张静态卡片

可以先让后端返回一段固定 SSE 数据来验证前端渲染是否打通。响应头设为 `Content-Type: text/event-stream`，每条事件占一行 `data: {JSON}`，事件之间留一个空行，并将 `threadId`、`runId` 替换为当前请求的值：

```text
data: {"type":"RUN_STARTED","threadId":"thread-1","runId":"run-1"}

data: {"type":"ACTIVITY_SNAPSHOT","messageId":"card-1","activityType":"a2ui-surface","replace":true,"content":{"a2ui_operations":[{"version":"v0.9","createSurface":{"surfaceId":"info-card"}},{"version":"v0.9","updateComponents":{"surfaceId":"info-card","components":[{"id":"root","component":"Card","title":"状态摘要","children":["summary"]},{"id":"summary","component":"Text","text":"配置已生效，共更新 3 项。"}]}}]}}

data: {"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-1","outcome":{"type":"success"}}

```

为了方便阅读，上面中间的 `ACTIVITY_SNAPSHOT` 事件展开后结构如下：

```json
{
  "type": "ACTIVITY_SNAPSHOT",
  "messageId": "card-1",
  "activityType": "a2ui-surface",
  "replace": true,
  "content": {
    "a2ui_operations": [
      {
        "version": "v0.9",
        "createSurface": { "surfaceId": "info-card" }
      },
      {
        "version": "v0.9",
        "updateComponents": {
          "surfaceId": "info-card",
          "components": [
            { "id": "root", "component": "Card", "title": "状态摘要", "children": ["summary"] },
            { "id": "summary", "component": "Text", "text": "配置已生效，共更新 3 项。" }
          ]
        }
      }
    ]
  }
}
```

### 交互示例：渲染表单并提交数据

将上面的 `ACTIVITY_SNAPSHOT` 替换为下面的对象，即可展示带输入框和提交按钮的表单（这里为便于阅读做了换行，实际发送时仍按单行 [SSE 事件](/plugins/ag-ui-data.md#共用的-sse-格式) 传输）：

```json
{
  "type": "ACTIVITY_SNAPSHOT",
  "messageId": "form-1",
  "activityType": "a2ui-surface",
  "replace": true,
  "content": {
    "a2ui_operations": [
      { "version": "v0.9", "createSurface": { "surfaceId": "input-form" } },
      {
        "version": "v0.9",
        "updateComponents": {
          "surfaceId": "input-form",
          "components": [
            { "id": "root", "component": "Card", "title": "补充信息", "children": ["name", "submit"] },
            { "id": "name", "component": "TextField", "label": "名称", "text": { "path": "/name" } },
            {
              "id": "submit",
              "component": "Button",
              "label": "提交",
              "action": { "name": "submit_form", "context": { "form": { "path": "/" } } }
            }
          ]
        }
      },
      {
        "version": "v0.9",
        "updateDataModel": { "surfaceId": "input-form", "path": "/", "contents": { "name": "" } }
      }
    ]
  }
}
```

数据绑定说明：

- `updateDataModel` 在根路径 `/` 下初始化了 `{ "name": "" }`。
- `TextField` 通过 `text: { "path": "/name" }` 绑定该字段，用户输入会实时更新卡片内的数据。
- 点击「提交」时，`action.context` 中的 `form: { "path": "/" }` 会提取当前整份数据对象；如果只需要回传单个字段，可以写成 `"context": { "name": { "path": "/name" } }`。

### 发送时的常见注意点

- **直接结束本轮连接**：发出表单卡片后，正常发送 `RUN_FINISHED` 结束当前 SSE 连接即可，**不要挂起连接等待用户填写**。前端只在本轮回复正常结束、会话空闲后才允许点击提交。
- **区分新建与更新**：`messageId` 标识这条活动消息。发新卡片时使用新的 `messageId`；原地更新同一张卡片时沿用原 `messageId`、设置 `replace: true`，并带齐重建该卡片所需的全部操作。
- **不要把卡片 JSON 塞进正文**：同一轮可以先发正文文字，结束正文后再发 `ACTIVITY_SNAPSHOT`，最后统一发一次 `RUN_FINISHED`。如果把卡片 JSON 写进 `TEXT_MESSAGE_CONTENT` 的 `delta`，前端只会把它当作普通文字显示。
- **保持数组结构**：`content` 必须是 JSON 对象、`a2ui_operations` 必须是数组。只需在写入 SSE 时对整个事件序列化一次，不要把 `a2ui_operations` 额外转成字符串。

## 3. 读取用户操作并回复

假设用户在上面的表单里输入了「示例项目」并点击「提交」，前端会沿用当前会话的 `threadId` 发起一轮新的 AG-UI 请求。提交的数据不在 `messages` 中，而是放在请求体的 `forwardedProps.a2uiAction.userAction` 里（以下仅展示相关字段）：

```json
{
  "forwardedProps": {
    "a2uiAction": {
      "userAction": {
        "name": "submit_form",
        "surfaceId": "input-form",
        "sourceComponentId": "submit",
        "context": { "form": { "name": "示例项目" } },
        "timestamp": "2026-12-17T01:28:52.539Z"
      }
    }
  }
}
```

后端处理逻辑：

1. **识别动作来源**：直接检查 `forwardedProps.a2uiAction.userAction`，不要依赖 `messages` 里出现新的用户文本消息来判断提交。
2. **校验并执行业务**：通过 `name`（对应按钮的 `action.name`）、`surfaceId`（所属卡片）和 `sourceComponentId`（按钮 `id`）路由到对应处理逻辑，再校验 `context.form.name` 并落库。
3. **返回处理结果**：可以像前面一样返回一张新卡片，也可以直接回复普通文字。

下面是返回文字回执的完整 SSE 事件（沿用当前 `threadId`，将 `run-2` 替换为本次请求的 `runId`）：

```text
data: {"type":"RUN_STARTED","threadId":"thread-1","runId":"run-2"}

data: {"type":"TEXT_MESSAGE_START","messageId":"receipt-1","role":"assistant"}

data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"receipt-1","delta":"已保存：示例项目。"}

data: {"type":"TEXT_MESSAGE_END","messageId":"receipt-1"}

data: {"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-2","outcome":{"type":"success"}}

```

> 前端在提交期间会自动禁用按钮，防止重复提交；收到新一轮回复或刷新历史记录后，旧卡片会自动变为只读。

## 4. 在历史会话中回显已提交的表单 \{#历史会话回显}

重新打开会话时，要让「补充信息」卡片的名称输入框显示「示例项目」，后端需要保留**原卡片的组件结构和提交成功后的字段值**。只保存「已保存：示例项目。」这条文字回执，前端只能显示文字。

### 提交成功后保存卡片

1. **发送卡片时**，保存 `ACTIVITY_SNAPSHOT.content.a2ui_operations` 数组，记录它所属的会话和消息。同一会话中不同表单使用不同的 `surfaceId`，方便提交时找到原卡片。
2. **收到提交时**，用请求的 `threadId` 和 `forwardedProps.a2uiAction.userAction.surfaceId` 找到这张卡片。上例的按钮把根路径 `/` 绑定到 `context.form`，所以 `userAction.context.form` 的值是 `{ "name": "示例项目" }`。
3. **业务保存成功后**，保留原来的 `createSurface` 和 `updateComponents`，将根路径的 `updateDataModel.contents` 从 `{ "name": "" }` 更新为 `{ "name": "示例项目" }`，保存更新后的操作数组。文字回执可以作为下一条助手消息单独保存。

> `form` 是按钮在 `action.context` 中指定的字段名。输入框绑定的是 `/name`，所以 `contents` 里直接放 `name`，不要再包一层 `form`。如果按钮只回传部分字段，按绑定路径更新对应的值，保留其他字段。

### 查询历史时返回卡片

接入[历史会话服务](/development/history-backend.md#数据格式参考)后，数据源的 `get(id)` 返回 LangChain 格式的消息。用一条 `ai` 消息和一条 `tool` 消息表示原卡片，把保存的操作数组放入 `artifact.a2ui`。查询历史时无需重发 SSE 事件，也不会重新执行提交操作。

```json
{
  "id": "thread-1",
  "title": "补充信息",
  "history": {
    "format": "langchain",
    "messages": [
      { "id": "user-1", "type": "human", "content": "填写项目名称" },
      {
        "id": "form-1",
        "type": "ai",
        "content": "",
        "tool_calls": [
          { "id": "a2ui:input-form", "name": "present", "args": {} }
        ]
      },
      {
        "id": "form-1-result",
        "type": "tool",
        "name": "present",
        "tool_call_id": "a2ui:input-form",
        "content": "",
        "artifact": {
          "a2ui": [
            { "version": "v0.9", "createSurface": { "surfaceId": "input-form" } },
            {
              "version": "v0.9",
              "updateComponents": {
                "surfaceId": "input-form",
                "components": [
                  { "id": "root", "component": "Card", "title": "补充信息", "children": ["name", "submit"] },
                  { "id": "name", "component": "TextField", "label": "名称", "text": { "path": "/name" } },
                  {
                    "id": "submit",
                    "component": "Button",
                    "label": "提交",
                    "action": { "name": "submit_form", "context": { "form": { "path": "/" } } }
                  }
                ]
              }
            },
            {
              "version": "v0.9",
              "updateDataModel": { "surfaceId": "input-form", "path": "/", "contents": { "name": "示例项目" } }
            }
          ]
        }
      },
      { "id": "receipt-1", "type": "ai", "content": "已保存：示例项目。" }
    ]
  }
}
```

`ai` 消息的 `tool_calls[].id` 和紧随其后的 `tool` 消息的 `tool_call_id` **必须相同**，均为 `a2ui:` 加上卡片的 `surfaceId`。这里用的是 `a2ui:input-form`，两处工具名均为 `present`。

重新打开会话后，名称输入框应显示「示例项目」，下方显示文字回执。**历史卡片自动只读**，不能再次提交，后端无需额外设置 `disabled`。未提交且未保存的编辑内容不会自动恢复。

## 5. 让模型生成卡片（提示词与 Schema） \{#模型提示词}

如果卡片结构基本固定，**建议由后端代码直接组装 `a2ui_operations`**（模型只负责输出业务参数或调用业务工具），无需让模型手写界面 JSON，可以跳过本节。

如果需要由模型动态决定何时出卡、展示哪些组件，先根据业务复杂度选一种接入方式：

| 接入方式                           | 适用场景                                              | 优缺点与建议                                                                                   |
| ------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **后端内部工具 + 裁剪 Schema（推荐）**     | 既有普通文字对话，又按需出卡或先发文字再发卡片                           | 模型正常流式回复文字；需要出卡时调用内部工具（如 `render_a2ui_card`），后端拦截并转为 `ACTIVITY_SNAPSHOT` 发给前端，不暴露为前端工具卡片 |
| **统一结构化输出（Structured Output）** | 每次回复固定走 JSON 通道（如 `{ message, a2ui_operations }`） | 格式稳定；注意不要把纯文字和裸 JSON 混在同一个无结构文本流里                                                        |
| **系统提示词 + 完整示例**               | 仅开放 3～5 个组件的轻量原型验证                                | 接入最快；模型可能多输出解释文字或代码围栏，后端需做好提取、校验和降级                                                      |

### 要不要给模型传 JSON Schema？

**不需要把整份官方 A2UI 规范的大 Schema 裸塞给模型**——完整规范冗长、消耗大量 Token，包含前端未实现的扩展，且其中的递归 `$ref` 或复杂 `oneOf` 往往不被部分模型的工具参数 / Structured Output 接口支持。

**但必须给模型一份裁剪后的组件目录（Catalog）或精简 Schema**，把当前应用实际开放的组件名、关键属性和允许的 `action.name` 写清楚：

- **组件名严格区分大小写**：前端内置支持 15 个标准组件：`Text`、`Image`、`Icon`、`Row`、`Column`、`List`、`Card`、`Divider`、`Button`、`TextField`、`CheckBox`、`ChoicePicker`、`DateTimeInput`、`Slider`、`Tabs`。未在列表中的名称（例如模型常猜的 `Checkbox`、`Input`、`Select`、`Form`）会被前端静默跳过。
- **按需开放组件**：本次业务只用到其中几种时，只把这几种写进目录/Schema 即可，减少模型选错的概率；如果开放了 `CheckBox`、`ChoicePicker`、`DateTimeInput`、`Slider`、`Tabs` 或项目通过 `defineA2uiComponent` 注册的自定义业务组件，需把对应的组件名和字段约定一起补进去（各组件字段见 [A2UI 插件 API](/plugins/a2ui.md)）。

### 推荐做法：用内部工具参数约束 Schema

在后端给模型注册一个内部工具 `render_a2ui_card`，用裁剪后的 JSON Schema 约束 `a2ui_operations` 的顶层骨架（下面的 Schema 兼容主流模型 API，接入业务时可继续把 `component` 或 `action.name` 收窄为具体枚举）：

```json
{
  "name": "render_a2ui_card",
  "description": "向用户展示一张 A2UI 交互卡片或表单。调用后后端会将其渲染给用户，无需在正文中重复输出 JSON。",
  "parameters": {
    "type": "object",
    "required": ["a2ui_operations"],
    "properties": {
      "a2ui_operations": {
        "type": "array",
        "description": "按顺序包含 createSurface、updateComponents，表单需额外包含 updateDataModel。",
        "items": {
          "type": "object",
          "required": ["version"],
          "properties": {
            "version": { "type": "string", "enum": ["v0.9"] },
            "createSurface": {
              "type": "object",
              "required": ["surfaceId"],
              "properties": { "surfaceId": { "type": "string" } }
            },
            "updateComponents": {
              "type": "object",
              "required": ["surfaceId", "components"],
              "properties": {
                "surfaceId": { "type": "string" },
                "components": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "required": ["id", "component"],
                    "properties": {
                      "id": { "type": "string" },
                      "component": {
                        "type": "string",
                        "enum": ["Card", "Column", "Row", "Text", "TextField", "Button"]
                      }
                    }
                  }
                }
              }
            },
            "updateDataModel": {
              "type": "object",
              "required": ["surfaceId", "path", "contents"],
              "properties": {
                "surfaceId": { "type": "string" },
                "path": { "type": "string" },
                "contents": { "type": "object" }
              }
            }
          }
        }
      }
    }
  }
}
```

### 配套的系统提示词模板

在系统提示词中写清**触发时机、组件目录、动作白名单和完整示例**（包含静态卡片与交互表单两种结构）。下面的示例沿用前文的 `info-card`、`input-form` 和 `submit_form`，接入实际业务时替换为你开放的组件和动作：

```text
根据用户请求选择合适的回复方式：
- 普通问答直接用文字回复；
- 需要查询数据或执行业务操作时，按原有规则调用业务工具；
- 仅在适合结构化展示多项信息，或需要用户填写表单时，调用 render_a2ui_card 工具输出卡片。

调用 render_a2ui_card 时必须遵守以下规则：
1. 每条操作对象只包含 "version": "v0.9" 和一个操作键（createSurface、updateComponents 或 updateDataModel），且使用同一个 surfaceId。
2. 根组件 id 固定为 "root"，卡片内组件 id 唯一。只使用以下组件（严格区分大小写）：
   - Card：title（标题）、children（子组件 id 数组）
   - Column / Row：children（子组件 id 数组）
   - Text：text（显示文本，只展示已知信息，不编造数据）
   - TextField：label（标签）、text（数据绑定，如 {"path": "/name"}）
   - Button：label（按钮文案）、action（动作对象）
3. 表单必须额外提供 updateDataModel，在路径 "/" 下初始化全部绑定字段的默认值（未知时置空，如 {"name": ""}）。
4. 允许的按钮动作只有：
   - submit_form：{"name": "submit_form", "context": {"form": {"path": "/"}}}
   不要自造未约定的动作名。只有在后端确认处理成功后，才能回复已保存。

示例 1（静态摘要卡片）：
{
  "a2ui_operations": [
    {"version": "v0.9", "createSurface": {"surfaceId": "info-card"}},
    {"version": "v0.9", "updateComponents": {"surfaceId": "info-card", "components": [
      {"id": "root", "component": "Card", "title": "状态摘要", "children": ["summary"]},
      {"id": "summary", "component": "Text", "text": "配置已生效，共更新 3 项。"}
    ]}}
  ]
}

示例 2（交互表单卡片）：
{
  "a2ui_operations": [
    {"version": "v0.9", "createSurface": {"surfaceId": "input-form"}},
    {"version": "v0.9", "updateComponents": {"surfaceId": "input-form", "components": [
      {"id": "root", "component": "Card", "title": "补充信息", "children": ["name", "submit"]},
      {"id": "name", "component": "TextField", "label": "名称", "text": {"path": "/name"}},
      {"id": "submit", "component": "Button", "label": "提交", "action": {"name": "submit_form", "context": {"form": {"path": "/"}}}}
    ]}},
    {"version": "v0.9", "updateDataModel": {"surfaceId": "input-form", "path": "/", "contents": {"name": ""}}}
  ]
}
```

> 如果采用统一 Structured Output（例如 `{ "message": "...", "a2ui_operations": [...] }`）而不使用内部工具，把上面提示词里的「调用 `render_a2ui_card` 工具」改为填写 `a2ui_operations` 字段即可。

### 在后端把模型输出转为活动快照

1. **提取卡片对象**：
   - **内部工具模式**：在后端拦截 `render_a2ui_card` 调用，直接取出参数中的 `a2ui_operations`。**不要把该内部工具作为 `TOOL_CALL_*` 事件发给前端**，而是改发 `ACTIVITY_SNAPSHOT`。
   - **结构化输出 / 文本模式**：优先直接读取结构化字段；如果从普通文本流解析，后端须先收齐完整 JSON 再解析，避免把半截 JSON 片段当作正文流式发给前端。
2. **校验安全性与完整性**：校验 `a2ui_operations` 是否为合法数组、每个 `component` 名称是否在前端支持列表中（含大小写）、容器引用的子组件 `id` 是否全部存在，以及 `action.name` 和字段是否符合后端约定。校验失败时可把具体错误反馈给模型重试，或降级为普通文字回复。
3. **封装并发送事件**：将校验通过的 `{"a2ui_operations": [...]}` 放入 [`ACTIVITY_SNAPSHOT`](#后端返回格式) 的 `content`，由后端补齐 `messageId`、`activityType: "a2ui-surface"` 和 `replace: true`。如果所使用的 Agent 框架已经自动完成该封装，直接透传即可，避免重复发送同一张卡片。

## 定制卡片与停用插件

### 定制内容、样式或业务组件

- **改字段、初值、布局或按钮动作**：直接调整服务端返回的 `a2ui_operations`，无需修改前端代码。
- **替换标准组件样式**：在项目的 `src/agent-ui/plugins/a2ui/index.tsx` 中通过 `components` 按标准名称（如 `TextField`、`Button`）[换成自己的 React 组件](/plugins/a2ui.md#standard-overrides)，可保留原有数据绑定能力。
- **新增自定义业务组件或设为只读**：同样编辑 `src/agent-ui/plugins/a2ui/index.tsx`（若项目使用其他源码目录，替换 `src/agent-ui`），完整配置见 [A2UI 插件 API](/plugins/a2ui.md)。

> A2UI 暂不开放新项目的源码接管，上述定制均在项目入口直接完成。此前已接管源码的项目会继续使用本地实现，并可在更新中心[同步实现源码](/updates/release-notes.md#已接管源码的插件)。

### 停用或卸载插件

- **临时停用**：在 Creator 输入 `/disable a2ui`，再次启用时会保留项目内的定制代码。
- **彻底卸载**：在 Creator 中说明「彻底删除 A2UI 插件和项目内的插件源码」，核对删除范围后确认。此操作会一并移除已接管的本地实现，重新安装时默认恢复为官方实现。
