# 用 A2UI 展示交互卡片

同一个行程助手，询问偏好时可以显示表单，保存后可以显示摘要。用 A2UI 时，Agent 服务在回复中描述要显示的组件、数据和操作，前端用已支持的组件把它们画出来。用户点击按钮后，服务在同一个会话里收到新请求。

## 什么时候用 A2UI

| 你希望实现的效果                  | 推荐做法                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------- |
| 每次回复展示的字段、选项或按钮随内容变化      | 用 A2UI，由 Agent 服务返回本次的界面描述                                                          |
| 对话中打开一张前端写好的表单，等用户填写后继续回答 | 注册 [`human` 工具](/development/frontend-tools.md)，在 `render` 里显示表单，用 `addResult()` 提交 |
| 到达指定业务步骤就必须显示固定表单         | 由业务程序判断步骤并显示[自定义插件](/development/create-plugin.md)或页面组件                             |

**谁决定何时出现，和用什么画出表单，是两个问题。** 服务端也可以按固定规则发送同一份 A2UI 数据。只启用插件不会自动触发表单。如果流程要求必填、校验通过后才能继续，业务服务也要检查这些条件。

## 1. 启用插件并试填表单

三个模板默认都未启用 `a2ui`。在 Creator 输入 `/enable a2ui`，选择「A2UI 交互卡片」并确认。使用内置组件时，无需再注册工具或编写 React 表单。

1. 打开「设置 → 连接 Agent」，选择「使用示例 Agent」。
2. 在「示例与回放」搜索 `a2ui-form-controls`，选择「A2UI 表单输入」。回到助理，发送一条消息。
3. 填写姓名，修改目的地，点击「保存」。在新卡片中切换到「查看原始提交数据」，检查是否收到了刚才修改的值。

<figure className="plugin-preview">

![行程偏好表单，姓名为李明，选择个人出行和首尔，取消机场接送](/images/plugins/a2ui-form.png)

<figcaption>示例 Agent 返回了姓名、日期、单选和复选控件。修改字段时，数据先保留在当前卡片中。</figcaption>
</figure>

<figure className="plugin-preview">

![保存后的回执展示李明的出行日期、目的地和机场接送选择](/images/plugins/a2ui-receipt.png)

<figcaption>示例 Agent 在下一条回复中返回保存摘要。接入业务服务后，由你的服务校验、保存并返回结果。</figcaption>
</figure>

只想试试按钮，可以切换到 `a2ui-interactive-order`，发送消息后选择「确认」或「取消」。两个[内置场景](/mock/builtin-scenarios.md)共用一个插件。

## 2. 让后端返回 A2UI 卡片 \{#后端返回格式}

切换到[自己的 Agent 服务](/development/connect-agent.md)后，**只配置模型提示词还不够**。模型负责描述卡片，后端负责把卡片数据作为 AG-UI 活动快照发给前端。如果后端框架已经发出了下面的事件，直接使用即可。

| 模型返回的内容 | 后端如何发送                                                            |
| ------- | ----------------------------------------------------------------- |
| 普通正文    | 沿用 `TEXT_MESSAGE_START`、`TEXT_MESSAGE_CONTENT`、`TEXT_MESSAGE_END` |
| 工具调用    | 沿用原来的[工具调用流程](/plugins/ag-ui-data.md#通用工具事件)                      |
| A2UI 卡片 | 发送 `ACTIVITY_SNAPSHOT`，将操作数组放在 `content.a2ui_operations`          |

### 先用固定数据验证显示效果

可以先让后端直接返回下面的内容。前端应显示一张标题为「行程摘要」的卡片。响应头设置为 `Content-Type: text/event-stream`，每条事件写成一行，后面留一个空行。把 `thread-1` 和 `run-1` 换成当前请求的 `threadId` 和 `runId`。

```text
data: {"type":"RUN_STARTED","threadId":"thread-1","runId":"run-1"}

data: {"type":"ACTIVITY_SNAPSHOT","messageId":"trip-summary-1","activityType":"a2ui-surface","replace":true,"content":{"a2ui_operations":[{"version":"v0.9","createSurface":{"surfaceId":"trip-summary"}},{"version":"v0.9","updateComponents":{"surfaceId":"trip-summary","components":[{"id":"root","component":"Card","title":"行程摘要","children":["summary"]},{"id":"summary","component":"Text","text":"首尔，12 月 2 日出发"}]}}]}}

data: {"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-1","outcome":{"type":"success"}}

```

- `messageId` 标识这条活动消息。新卡片使用新的消息 ID。更新同一条消息时，沿用原 ID 并设置 `replace: true`，带齐重建卡片所需的操作。
- `activityType` 填 `a2ui-surface`。`content` 是对象，`a2ui_operations` 是数组。只在写入 SSE 时序列化整个事件，避免把数组转成字符串。
- 同一轮可以先发正文，再发卡片。正文结束后发送快照，最后发送一次 `RUN_FINISHED`。把卡片 JSON 写进正文的 `delta`，前端只会把它当作文字。

### 让用户填写并保存

把上例中间的活动快照换成下面的对象，就能显示姓名输入框和保存按钮。这里为了阅读分行展示，发送时仍是一条 [SSE 事件](/plugins/ag-ui-data.md#共用的-sse-格式)。

```json
{
  "type": "ACTIVITY_SNAPSHOT",
  "messageId": "trip-form-1",
  "activityType": "a2ui-surface",
  "replace": true,
  "content": {
    "a2ui_operations": [
      { "version": "v0.9", "createSurface": { "surfaceId": "trip" } },
      {
        "version": "v0.9",
        "updateComponents": {
          "surfaceId": "trip",
          "components": [
            { "id": "root", "component": "Card", "title": "行程偏好", "children": ["name", "save"] },
            { "id": "name", "component": "TextField", "label": "姓名", "text": { "path": "/name" } },
            {
              "id": "save",
              "component": "Button",
              "label": "保存",
              "action": { "name": "save_trip", "context": { "preferences": { "path": "/" } } }
            }
          ]
        }
      },
      {
        "version": "v0.9",
        "updateDataModel": { "surfaceId": "trip", "path": "/", "contents": { "name": "" } }
      }
    ]
  }
}
```

- `createSurface` 创建一张卡片，后续操作用同一个 `surfaceId` 找到它。
- `updateComponents` 从 `root` 开始排列组件。`children` 中的 `name` 和 `save` 对应两个子组件的 `id`。
- `updateDataModel` 设置初值。输入框读写 `/name`，点击「保存」时，`preferences` 取 `/` 对应的整份当前数据。只想提交姓名时，可以写 `"context": { "name": { "path": "/name" } }`。

发完表单后，正常结束本轮回复。前端在本轮成功结束、会话空闲后允许提交。后端无需保持这次连接等待用户填写。

## 3. 读取用户操作并回复

用户输入「李明」并保存后，前端沿用原来的 `threadId` 发起新一轮请求。后端从 `forwardedProps.a2uiAction.userAction` 读取动作。下面只列出相关字段。

```json
{
  "forwardedProps": {
    "a2uiAction": {
      "userAction": {
        "name": "save_trip",
        "surfaceId": "trip",
        "sourceComponentId": "save",
        "context": { "preferences": { "name": "李明" } },
        "timestamp": "2026-12-17T01:28:52.539Z"
      }
    }
  }
}
```

`name` 来自按钮的 `action.name`，`sourceComponentId` 来自按钮的 `id`。后端先判断动作和所属卡片，再校验 `context.preferences.name` 并保存。不要依赖输入框里出现一条新的用户消息来识别这次提交。

保存成功后，可以像示例 Agent 一样返回新卡片，也可以直接回复文字。下面是文字回执的完整事件顺序。沿用本次请求的 `threadId`，把 `run-2` 换成提交时新请求的 `runId`。

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-2"}
{"type":"TEXT_MESSAGE_START","messageId":"receipt-1","role":"assistant"}
{"type":"TEXT_MESSAGE_CONTENT","messageId":"receipt-1","delta":"已保存李明的行程偏好。"}
{"type":"TEXT_MESSAGE_END","messageId":"receipt-1"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-2","outcome":{"type":"success"}}
```

## 4. 配置模型提示词 \{#模型提示词}

如果卡片由后端按业务规则生成，可以跳过这一步。需要模型根据回复内容决定何时展示卡片时，把下面的提示词加入 Agent 的系统提示词。示例沿用上面的行程表单，只开放 `save_trip` 动作。接入自己的业务时，把动作名、字段和提交格式一起换成后端实际支持的内容。

```text
根据用户的问题选择回复方式。普通问答直接用文字回答。需要查询数据或执行业务操作时，按原有规则调用工具。适合集中展示多项信息或需要用户填写行程偏好时，才生成卡片。

生成卡片时，只输出一个 JSON 对象，顶层字段为 a2ui_operations，值为 A2UI v0.9 操作数组。不加 Markdown 代码围栏、说明文字或 SSE 事件。不要把卡片当成工具调用。

生成一张卡片时遵循以下规则。
1. 每个操作都带 "version":"v0.9"。先用 createSurface 创建卡片，再用 updateComponents 提供组件。所有操作使用相同的 surfaceId。
2. 根组件的 id 为 root。每个组件的 id 在卡片内唯一。用 Card、Column 或 Row 的 children 按顺序引用子组件 id，用 Text 的 text 显示内容。只展示已知信息，不编造数据。
3. 填写行程偏好时，使用 TextField 和 Button。姓名输入框的 label 为“姓名”，text 为 {"path":"/name"}。用 updateDataModel 在路径 "/" 设置 contents，姓名未知时用 {"name":""}。
4. 保存按钮的 id 为 save，label 为“保存”，action 为 {"name":"save_trip","context":{"preferences":{"path":"/"}}}。不要生成其他动作。只有收到业务服务确认后，才能回复保存成功。

下面是仅展示行程摘要时的输出示例。
{
  "a2ui_operations": [
    {"version":"v0.9","createSurface":{"surfaceId":"trip-summary"}},
    {"version":"v0.9","updateComponents":{"surfaceId":"trip-summary","components":[
      {"id":"root","component":"Card","title":"行程摘要","children":["summary"]},
      {"id":"summary","component":"Text","text":"首尔，12 月 2 日出发"}
    ]}}
  ]
}
```

### 把模型输出转换成活动快照

1. 如果模型支持结构化输出，直接读取卡片对象。如果模型流式返回 JSON，先收齐卡片内容再解析，避免把 JSON 片段发到正文。
2. 检查操作数组、组件引用和按钮动作。确认组件受前端支持，动作和字段符合业务约定。校验失败时可以改用文字回复。
3. 把模型返回的整个对象放进 [`ACTIVITY_SNAPSHOT`](#后端返回格式) 的 `content`，由后端填写 `messageId`、`activityType` 和 `replace`。如果框架已完成转换，同一张卡片只发一次。

## 修改卡片或停用插件

A2UI 暂不开放源码接管。可以直接在项目入口定制卡片。已经接管的项目继续使用本地实现，仍可在更新中心[同步实现源码](/updates/release-notes.md#已接管源码的插件)。

- 改字段、初值、布局或按钮动作，调整服务端返回的 `a2ui_operations`。
- 把输入框、按钮等[换成自己的 React 组件](/plugins/a2ui.md#standard-overrides)，在 `components` 中按标准名称注册即可。保留原有数据绑定，无需接管源码。
- 增加业务组件或限制为只读，编辑项目的 `src/agent-ui/plugins/a2ui/index.tsx`。项目使用其他源码目录时，替换 `src/agent-ui`。见 [A2UI 插件 API](/plugins/a2ui.md)。
- 临时停用时输入 `/disable a2ui`，再次启用时保留项目定制。需要彻底卸载时，告诉 Creator「彻底删除 A2UI 插件和项目内的插件源码」，核对删除范围后确认。已接管的实现也会删除，重装时默认使用官方实现。
