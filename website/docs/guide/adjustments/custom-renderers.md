---
title: "工具与结果展示定制"
---

# 工具与结果展示定制

本例以招行 AI 工作台为例，演示如何将工具 `query_tickets` 的返回结果定制为业务工单卡片，并与页面操作联动。

## 本次怎么说

> 把助理收到的 query_tickets 结果显示成工单卡片，展示工单号、标题和状态，提供“选中工单”和“查看详情”。空结果显示“未找到工单”，失败用简洁业务提示。保留现有工具状态、确认、取消和重试；打开历史时不要重新查询。复用已有工作台选择与详情接口，中英文都要有，直接实施并校验。

把工具名、返回数据结构和已有页面方法一并交给 Creator。例如正常结果：

```json
{"items":[{"id":"FW-20261022-001","title":"信用卡账单分期规则咨询","status":"pending"},{"id":"FW-20261022-002","title":"手机银行登录设备变更","status":"processing"}]}
```

空结果为 `{"items":[]}`，业务失败为 `{"error":{"code":"DEMO_SERVICE_UNAVAILABLE"}}`。渲染器只负责把收到的结果展示为卡片，不重复执行后端工具。

## Creator 实际怎样处理

确认方案后，Creator 会创建项目自有的结果展示插件和双语文案，并在 `applicationPlugins` 中启用，全程无需接管官方插件源码。

![结果展示插件完成启用后的回执。](/images/guide/examples/20261106/cards-reply.jpg)

定制前，同一工具结果以默认样式展示：

![定制前的工单工具结果。](/images/guide/examples/20261106/cards-before.jpg)

## 正常、空结果与失败

正常数据展示为工单卡片，状态翻译为「待受理」「处理中」，同时保留底部回复操作：

![工单结果卡片效果。](/images/guide/examples/20261106/cards-normal.jpg)

空结果和业务失败分别展示友好提示，不暴露原始 JSON 或内部错误码：

![空结果提示。](/images/guide/examples/20261106/cards-empty.jpg)

![业务失败提示。](/images/guide/examples/20261106/cards-error.jpg)

切换英文后，状态标签和操作按钮同步切换，业务工单标题保留原始内容：

![结果卡片的英文界面。](/images/guide/examples/20261106/cards-english.jpg)

## 选择、详情、重试与取消

点击「选中工单」会同步更新当前工单卡片和业务表格（见[业务状态与页面联动](/guide/adjustments/state-and-events)）；点击「查看详情」直接打开已有的工单详情抽屉：

![从结果卡片打开对应工单详情。](/images/guide/examples/20261106/cards-details.jpg)

支持在失败后点击「重试」重新生成（显示新分支 `2 / 2`），也保留等待和停止生成的标准工具交互：

![重试后重新生成正常结果。](/images/guide/examples/20261106/cards-retry.jpg)

![等待结果时的标准工具显示。](/images/guide/examples/20261106/cards-pending.jpg)

![点击停止后的取消状态。](/images/guide/examples/20261106/cards-cancelled.jpg)

涉及审批或中断数据时，继续交由标准工具卡片处理。

## 会话隔离与历史检查范围

新建会话时旧卡片不会残留；重新打开包含查询结果的历史会话时，会直接渲染原有卡片，不会重新发起 Agent 请求或业务查询：

![重新打开历史会话后展示原有结果。](/images/guide/examples/20261106/cards-history.jpg)

:::tip 接入真实历史服务后
如需跨页面刷新持久化展示，按[接入历史会话服务](/development/history-backend)保存和读取工具调用记录，再复核刷新后的渲染效果。
:::

需要自己编写代码时，见[手动修改插件：已有结果的渲染定制](/development/component-customization#已有结果的渲染定制)。
