# 功能概览

Agent UI 把对话、任务过程和结果放在同一个界面中。用户既可以直接向助理提问，也可以结合当前业务页面和手边的材料，完成分析、查阅与处理工作。

界面由插件组合而成。消息输入框、会话列表、任务进度卡片和图表展示等都是插件，可以按需搭配。

先打开对应插件的“常见需求”，按想实现的效果查属性或服务入口，再看“代码示例”中的具体写法。例如，[历史会话自定义时间和业务分组](/plugins/conversation-thread-list.md#example-2)、[输入框高度和发送快捷键](/plugins/composer.md#example-1)、[建议先填入草稿](/plugins/conversation-suggestions.md#example-1)、[操作栏始终显示](/plugins/response-footer.md#example-1)。

需要后端数据的插件，在“显示条件与数据来源”中说明事件格式、必需字段和显示条件，汇总见[AG-UI 数据格式与插件数据接入](/plugins/ag-ui-data.md)。“属性”列出类型、默认值和行为；“开发 API”列出公开入口、Hook、服务和其他插件的调用示例。跨插件通用能力见 [API 参考](/reference/index.md)。

插件还可以向其他功能提供数据和操作，例如用图表数据组合表格、从文件卡片打开业务预览、读取另一段历史，或由结果卡片打开详情侧栏，见[插件联动与取数](/development/plugin-interaction.md)。

## 界面形态

同一套对话能力可以放进不同的界面形态，适应不同的使用场景。

**工作台**：以聊天为中心，把会话列表、消息和输入框集中在一个工作区。

![工作台：会话列表、开场建议和消息输入框](/images/agent-ui/layout-workbench-hd.png)

工作台还可使用[多内容侧栏](/plugins/workbench-panel.md)：在对话旁打开自定义内容，通过顶部标签切换，关闭和收起时保留状态；其他插件可以直接打开指定内容。

[功能菜单](/plugins/navigation-menu.md)可以放在会话列表上方，通过 [Stack 容器](/development/layout-and-composition.md#stack-navigation)选择整个右侧区域。各功能视图是独立插件，切走聊天后保留草稿和后台运行。

**悬浮助手**：从业务页面角落展开，用户可以一边查看页面，一边与助理沟通。

![悬浮助手：在业务页面上展开聊天窗口](/images/agent-ui/layout-assistant-hd.png)

**嵌入式助手**：与文档、表单等内容并排，融入页面中的固定区域。

![嵌入式助手：左侧编辑文档，右侧与 Agent 对话](/images/agent-ui/layout-embedded-hd.png)

<span id="消息与回复"></span>
<span id="附件语音与快捷输入"></span>
<span id="停止重试与编辑"></span>

## 业务对话

接入业务后，助理可以结合当前工单、订单或文档回答问题，也可以根据对话打开相关内容。用户不必反复复制页面信息，就能围绕同一件事继续沟通。

![从工单页面发起分析，右侧助理结合当前工单给出补寄建议](/images/agent-ui/outcome-business-analysis.png)

除了文字提问，还可以带上附件、引用已有消息，或使用语音与快捷输入。回复逐步呈现，支持文字、表格和代码；需要补充条件时，也能停止、修改问题或重新获取回答。

![发送季度销售数据附件后，获得销售表现总结和后续建议](/images/agent-ui/outcome-material-review.jpg)

<span id="思考工具与任务进度"></span>
<span id="提问与审批"></span>

## 任务协作

处理复杂任务时，界面可以呈现思考内容、工具调用、计划和进度，让用户了解当前做到哪一步。需要补充信息或确认操作时，助理可以在对话中提问、提供选项，或等待用户审批后继续。

![任务计划：已完成的步骤、当前步骤和停止按钮](/images/agent-ui/execution-plan.jpg)

![操作确认：展示具体操作，并提供允许和拒绝按钮](/images/plugins/tool-fallback-approval.jpg)

<span id="来源文件与图表"></span>

## 结果交付

一次回复可以同时包含分析结论、图表、参考来源和报告文件。用户既能查看结果和依据，也能复制、导出或下载，继续编辑与分享。

希望用户直接在回复中选择选项、填写表单或确认操作时，可以让 Agent 返回 [A2UI 交互卡片](/plugins/a2ui.md)。

![销售复盘成品：分析结论、季度图表、数据来源和可下载报告](/images/agent-ui/outcome-report-delivery.png)

<span id="会话与历史记录"></span>
<span id="主题语言与账号"></span>

## 应用体验

通过会话列表查找历史记录，继续之前的问题，或开始新的对话。主题、界面语言、助理名称与头像，以及登录和账号入口，让对话界面与应用的整体体验保持一致。

各项功能的效果与使用说明，见左侧对应的插件页面。

## 提供服务与数据的插件

有些插件主要为其他插件提供共享状态、操作或数据，通常没有单独的可见界面。例如，主题切换控件使用主题服务，会话列表通过会话服务和数据源读取历史记录。它们同样参与插件组合，使用时需要与依赖它们的功能一起配置。

下表列出这类插件及其开发接入入口。各插件页面介绍用途和定制需求，配置文件、接入步骤与代码示例见对应的开发文档。

| 插件                                               | 主要提供什么           | 开发文档                                                                                   |
| ------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------------- |
| [主题服务](/plugins/theme-provider.md)               | 当前主题及主题切换状态      | [主题与样式](/development/theme-and-styling.md)                                             |
| [语言服务](/plugins/locale-provider.md)              | 当前语言及界面文案        | [语言与文案](/development/localization.md)                                                  |
| [会话数据源](/plugins/conversation-data-source.md)    | 历史会话接口的请求与数据转换   | [接入历史会话](/development/history-backend.md)                                              |
| [会话服务](/plugins/conversation-service.md)         | 会话列表、缓存、选择和管理操作  | [历史会话接入](/development/history-backend.md)、[业务页面控制](/development/react-host-control.md) |
| [会话命令源](/plugins/conversation-command-source.md) | `/` 菜单的命令列表与选择行为 | [提及搜索与快捷命令](/development/composer-sources.md)                                          |

需要自己编写提供服务的插件时，见 [`usePluginService`](/reference/use-plugin-service.md)。

## 技能与跨插件组合

[技能选择（开发中）](/plugins/skills.md)提供选择入口，[当前技能预览](/plugins/skills-selection.md)在输入框内显示和移除选择；两个 UI 插件通过 Service 共享技能选择，发送后的只读标签来自消息快照。其他插件如何打开侧栏内容，见[多内容侧栏的打开方式](/plugins/workbench-panel.md#让其他插件打开指定内容)。
