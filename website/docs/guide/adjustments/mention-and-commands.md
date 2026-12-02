---
title: "自定义 @ 候选与 / 命令"
---

# 自定义 @ 候选与 / 命令

本例以招行 AI 工作台为例，演示如何通过 Creator 接入 `@` 搜索员工和 `/` 快捷填入草稿命令。

## 先准备好接口信息

开始前，先把接口说明、返回样例和引用类型约定告诉 Creator。本例使用演示接口 `GET /api/employees?q=关键词`，返回姓名、部门和稳定员工 ID：

```json
{"items":[{"id":"employee_84721","name":"张三","department":"产品部"}]}
```

没有匹配时返回 `items: []`；发送时引用类型约定为 `user`，后端按员工 ID 查询资料。接入真实业务时，把实际地址、鉴权方式、返回格式和引用类型一并提供给 Creator 即可。

## 本次怎么说

> 在当前 AI 工作台输入框增加 @ 搜索员工，候选显示姓名和部门，选择后保留稳定员工 ID，让 Agent 按 ID 获取资料。接口与返回样例已提供，保留加载、空结果、失败和重试提示。
>
> / 菜单增加短名称“查询工单”，选中后把“查询我的待处理工单”填入草稿，不自动发送，保留标准“新建会话”。英文菜单为“Query tickets”，草稿为“Query my pending tickets”。

先通过 Creator 启用 `@ 提及搜索`、`/ 快捷命令` 和 `会话命令源` 插件，再发送上述需求。Creator 会在项目应用层完成接入与双语文案配置，无需接管官方插件源码：

![输入功能接入后的修改回执。](/images/guide/examples/20261106/mention-slash-reply.jpg)

## 命令菜单与纯文本草稿

输入 `/` 后，菜单显示「查询工单」，同时保留标准的「新建会话」：

![命令菜单同时保留自定义命令与新建会话。](/images/guide/examples/20261106/slash-menu.jpg)

选中「查询工单」后，输入框填入纯文本草稿「查询我的待处理工单」，不会自动发送：

![选中命令后填入纯文本草稿。](/images/guide/examples/20261106/slash-draft.jpg)

切换英文后，菜单名称与填入草稿均自动切换为英文：

![英文命令填入 Query my pending tickets。](/images/guide/examples/20261106/slash-english-draft.jpg)

## 员工候选与发送

输入 `@张` 后，候选列表展示姓名与部门：

![接口返回的员工候选列表。](/images/guide/examples/20261106/mention-options.jpg)

选中员工后，输入框会保留 `user` 类型和稳定 ID `employee_84721`：

![选择员工后保留结构化引用与稳定 ID。](/images/guide/examples/20261106/mention-selected.jpg)

发送「请查询他的部门和职务」后，Agent 按员工 ID 返回对应资料，消息中也清晰展示员工引用：

![发送员工引用后收到的回复。](/images/guide/examples/20261106/mention-agent-reply.jpg)

## 空结果与失败处理

没有匹配项时提示「没有匹配项」；接口异常时展示友好提示与「重试」入口，不直接暴露原始错误信息：

![空结果提示。](/images/guide/examples/20261106/mention-empty.jpg)

![接口失败时的提示与重试入口。](/images/guide/examples/20261106/mention-error.jpg)

相关公开能力见[搜索对象](/plugins/mention-trigger)和[使用命令](/plugins/slash-command-trigger)。
