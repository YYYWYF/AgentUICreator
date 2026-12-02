---
title: "Agent 驱动的动态界面"
---

# Agent 驱动的动态界面

本例以招行 AI 工作台为例，演示如何根据 Agent 返回的自定义事件在对话中动态渲染一个可交互的工单筛选表单。

## 本次怎么说

> 助手收到工单筛选数据时，显示关键词、状态和“查询”按钮。空关键词可以查询全部，只有用户提交时才调用已有工单查询服务。支持等待、取消、空结果和失败重试；结果可以选中工单、打开现有详情。无效数据给业务提示，切换中英文保留输入，新建或重开会话不要自动查询、不要自动发送聊天。直接实施并校验，保持左侧聊天、右侧会话列表和其他助理不变。

同时提供业务查询、选择和详情接口说明，以及事件样例：

```jsonl
{"type":"CUSTOM","name":"app.ticket.filter","value":{"formId":"ticket-filter-1","keyword":"","status":"all","statuses":["all","pending","processing","resolved"]}}
```

其中 `all` 表示全部状态，其余分别对应待受理、处理中、已完成；查询服务接收关键词、状态和取消信号，返回工单数组。

## Creator 实际怎样处理

确认方案后，Creator 会创建项目自有的消息插件，补齐数据校验、双语文案、查询交互和局部样式，并完成事件 Schema 接入与插件注册，无需接管官方插件源码。

![Creator 完成插件注册和启用后的修改回执。](/images/guide/examples/20261106/dynamic-reply.jpg)

## 收到事件后显示表单

收到自定义事件后，对话中显示筛选表单，但不会自动发起查询：

![收到 CUSTOM 事件后的初始表单，等待用户提交。](/images/guide/examples/20261106/dynamic-initial.jpg)

输入关键词（如「手机」）、选择「处理中」并点击「查询」后展示匹配结果；点击「选中工单」或「查看详情」可直接与业务页面联动，同时保留当前筛选条件与结果：

![组合筛选及选中工单后的页面效果。](/images/guide/examples/20261106/dynamic-filtered.jpg)

![从表单结果打开业务详情抽屉。](/images/guide/examples/20261106/dynamic-details.jpg)

切换中英文时，已输入的关键词、所选状态和当前查询结果都会保留：

![切换英文后保留输入与查询结果。](/images/guide/examples/20261106/dynamic-english.jpg)

## 空结果、失败、重试与取消

无匹配结果时提示空态文案：

![空结果提示。](/images/guide/examples/20261106/dynamic-empty.jpg)

查询失败时显示友好提示和「重试」按钮，不暴露原始异常；修改条件后点击重试可恢复正常结果：

![查询失败与重试入口。](/images/guide/examples/20261106/dynamic-error.jpg)

![更正条件后通过重试恢复结果。](/images/guide/examples/20261106/dynamic-retry.jpg)

查询耗时较长时显示「查询中…」和「取消」按钮，点击取消即可中止本次请求并恢复按钮可用：

![查询等待与取消入口。](/images/guide/examples/20261106/dynamic-pending.jpg)

![点击取消后的表单状态。](/images/guide/examples/20261106/dynamic-cancelled.jpg)

## 无效数据与会话切换

事件参数无效时显示错误提示，不渲染可提交表单：

![无效事件数据的错误提示。](/images/guide/examples/20261106/dynamic-invalid.jpg)

新建会话不会带入旧表单；重新打开原会话时，表单按原始事件初始值展示，不会自动发起查询：

![重新打开原会话，表单等待用户手动查询。](/images/guide/examples/20261106/dynamic-history.jpg)

:::tip 接入真实历史服务后
表单手动查询的结果不会自动作为新的 Agent 消息写入历史；如需跨刷新持久化历史事件，可结合[接入历史会话服务](/development/history-backend)一并验证。
:::

需要自己接入事件和渲染器时，见[自定义 AG-UI 事件与消息渲染](/development/custom-ag-ui-events)。
