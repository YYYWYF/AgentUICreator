---
title: "使用 Creator"
description: 配好开发入口和模型服务，通过对话调整 Agent 前端，并用模拟场景检查效果。
---

# 使用 Creator

Creator 是帮你开发 Agent 前端的编码助手。你描述想要的效果，它检查工程、修改代码并运行相关检查。

## 从一个具体需求开始

在 Creator 输入框中说明**想改哪里、希望变成什么样、哪些内容需要保留**。不必先知道插件 ID 或文件路径。

例如：

> 把助理名字改成「小招」，欢迎语改成「你好，我是小招，有什么可以帮你？」，推荐问题换成账户余额、转账到账时间和信用卡账单。保留现有布局。

Creator 会检查当前工程，再修改对应代码。需要补充服务信息或确认操作时，先在对话中回答；完成后查看修改回执，并回到页面检查实际效果。

修改触发页面热更新或刷新时，Creator 会自动重连当前任务并继续显示进度。想结束任务，使用「停止」；切换或关闭工程也会停止旧工程的任务。如果重启了 Creator 服务，原任务不能自动恢复，请先检查已有修改和回执，再发送新请求。

想先了解工程，可以明确说「先不要修改文件」；想继续调整上一轮结果，可以说明要保留和修改的部分。

完整的提问、实际回复和效果截图见[对话定制示例](/guide/examples/)。

## 按需求开始

| 想做什么 | 操作说明 |
| --- | --- |
| 调整布局、宽度、按钮位置或插件组合 | [布局与插件](/guide/adjustments/) |
| 修改颜色、样式或默认主题 | [主题与样式](/guide/adjustments/themes) |
| 修改提示、按钮文字和中英文 | [语言与文案](/guide/adjustments/localization) |
| 搜索员工、添加填入草稿的快捷命令 | [@ 提及与命令菜单](/guide/adjustments/mention-and-commands) |
| 让助理与业务页面选中同一张工单 | [业务状态与页面联动](/guide/adjustments/state-and-events) |
| 定制工具返回的工单卡片 | [工具与结果展示](/guide/adjustments/custom-renderers) |
| 根据 Agent 数据展示筛选表单 | [动态界面](/guide/adjustments/generative-ui) |
| 增加业务卡片或新的界面功能 | [增加功能](/guide/add-function) |
| 检查修改是否符合预期 | [检查修改效果](/guide/examples/verify-results#检查清单) |

这些日常调整可以直接通过对话完成。需要自己编写业务联动、组件或插件时，进入[开发文档](/development/)；查某个插件的属性和组件接口，进入[插件](/plugins/)。复杂功能也可以继续交给 Creator 分析和实现。

## 配置要求与功能

| 配置项 | 功能 | 配置说明 |
| --- | --- | --- |
| 开发页面入口 | 在自己的页面中展开 Creator，边看效果边修改 | 首次按[开始使用](/start/)安装，其他工程见 [Umi 4](/guide/creator-dock-umi) 或 [Rsbuild / Webpack / CRACO](/guide/creator-dock-rsbuild-webpack) |
| 模型地址、密钥和模型名 | 让 Creator 理解需求、分析工程和编写代码 | [模型与工具配置](/guide/configuration) |
| 业务 Agent 的 AG-UI 地址 | 让生成的助理处理真实业务对话 | [连接 Agent](/development/connect-agent) |
| Mock 场景（可选） | 后端未就绪时，测试流式回复、工具调用、审批和异常状态，无需模型密钥 | [Mock 服务](/mock/) |

## Creator 功能概览

| 需求类型 | Creator 功能 |
| --- | --- |
| 了解工程或讨论方案 | 检查当前布局、插件和代码，解释实现、比较改造方案 |
| 调整界面 | 修改布局、主题、尺寸、文案及窄屏表现 |
| 组合与定制插件 | 添加、启用、停用插件，调整组件参数、组合和渲染方式，也可开发自定义插件 |
| 维护版本 | 通过[更新中心](/updates/)查看更新，审查后升级依赖或同步已接管的插件源码 |

快捷开关见[Creator 命令](/guide/commands)，修改完成后按[定制效果验证](/guide/examples/verify-results#检查清单)检查页面。
