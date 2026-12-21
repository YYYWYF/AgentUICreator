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

## 2. 让服务返回一张表单

切换到[自己的 Agent 服务](/development/connect-agent.md)。下面把行程表单简化为一个姓名输入框和一个保存按钮。一次回复按顺序发送 `RUN_STARTED`、`ACTIVITY_SNAPSHOT`、`RUN_FINISHED`。开始和结束事件使用请求中的 `threadId` 和 `runId`。

中间的活动快照如下。发送时把整个对象序列化为一条 [SSE 事件](/plugins/ag-ui-data.md#共用的-sse-格式)。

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

`replace: true` 会替换同一 `messageId` 的旧快照。每次替换都要带齐重建该卡片所需的操作。把这段 JSON 放进普通文字回复，前端只会把它当作文字。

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

保存成功后，可以像示例 Agent 一样返回新卡片，也可以直接回复文字。下面是后一种方式的完整事件顺序，示例中的 `run-2` 要换成本次请求的 `runId`。

```jsonl
{"type":"RUN_STARTED","threadId":"thread-1","runId":"run-2"}
{"type":"TEXT_MESSAGE_START","messageId":"receipt-1","role":"assistant"}
{"type":"TEXT_MESSAGE_CONTENT","messageId":"receipt-1","delta":"已保存李明的行程偏好。"}
{"type":"TEXT_MESSAGE_END","messageId":"receipt-1"}
{"type":"RUN_FINISHED","threadId":"thread-1","runId":"run-2","outcome":{"type":"success"}}
```

## 修改卡片或停用插件

A2UI 暂不开放源码接管。可以直接在项目入口定制卡片。已经接管的项目继续使用本地实现，仍可在更新中心[同步实现源码](/updates/release-notes.md#已接管源码的插件)。

- 改字段、初值、布局或按钮动作，调整服务端返回的 `a2ui_operations`。
- 把输入框、按钮等[换成自己的 React 组件](/plugins/a2ui.md#standard-overrides)，在 `components` 中按标准名称注册即可。保留原有数据绑定，无需接管源码。
- 增加业务组件或限制为只读，编辑项目的 `src/agent-ui/plugins/a2ui/index.tsx`。项目使用其他源码目录时，替换 `src/agent-ui`。见 [A2UI 插件 API](/plugins/a2ui.md)。
- 临时停用时输入 `/disable a2ui`，再次启用时保留项目定制。需要彻底卸载时，告诉 Creator「彻底删除 A2UI 插件和项目内的插件源码」，核对删除范围后确认。已接管的实现也会删除，重装时默认使用官方实现。
