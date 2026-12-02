# 对话定制示例

直接描述想改哪里、希望变成什么样、哪些功能需要保留，Creator 会检查工程并选择修改位置。以下示例均基于「招行客户服务工作台」演示工程。

## 本组使用的工作台

工作台包含三个相互独立的助理入口，定制其中一个不会影响另外两个：

| 工作台入口  | 助理形态                |
| ------ | ------------------- |
| AI 工作台 | 工作台模板，左侧聊天、右侧会话列表   |
| 服务工单   | 悬浮助手，点击右下角入口展开或收起面板 |
| 业务协同   | 嵌入式，与工单列表并排显示       |

常见调整以「AI 工作台」的工作台模板为基线：

![招行 AI 工作台：左侧为聊天区域，右侧为会话列表。](/images/guide/examples/20261106/cmb-platform-right-before.jpg)

### 服务工单与业务协同入口

服务工单使用悬浮助手：

![服务工单页面右下角的悬浮助手入口。](/images/guide/examples/20261106/cmb-tickets-floating.jpg)

业务协同使用嵌入式助手：

![业务协同页面中的工单列表与右侧嵌入式助手。](/images/guide/examples/20261106/cmb-embedded-final.jpg)

调整 AI 工作台样式后，服务工单的悬浮助手仍保持独立外观：

![服务工单仍保留悬浮助手展开后的对话面板。](/images/guide/examples/20261106/cmb-tickets-assistant-final.jpg)

## 按需求查看示例

| 想调整什么            | 示例                                                      |
| ---------------- | ------------------------------------------------------- |
| 名称、头像、欢迎语和推荐问题   | [修改名称与欢迎内容](/guide/examples/brand-copy.md)              |
| 会话栏宽度、按钮位置和功能开关  | [布局与插件组合](/guide/adjustments/index.md)                  |
| 品牌色、圆角、字号和主题     | [主题与样式](/guide/adjustments/themes.md)                   |
| 输入提示、可访问名称和中英文   | [语言与文案](/guide/adjustments/localization.md)             |
| 搜索员工和填入工单查询草稿    | [@ 提及与命令菜单](/guide/adjustments/mention-and-commands.md) |
| 助理与业务页面选中同一张工单   | [业务状态与页面联动](/guide/adjustments/state-and-events.md)     |
| 将查询结果显示为工单卡片     | [工具与结果展示](/guide/adjustments/custom-renderers.md)       |
| 按 Agent 数据显示筛选表单 | [动态界面](/guide/adjustments/generative-ui.md)             |
| 在对话区增加当前工单卡片     | [增加新的界面功能](/guide/add-function.md)                      |

## 怎样描述需求与继续调整

提供目标文案、尺寸或交互，并说明要保留的内容。只想了解现状时，明确说「先不要修改文件」；需要接业务功能时，将实际接口说明、返回样例和页面操作说明一起提供。

页面有偏差，就继续描述看到的问题。例如「卡片标题下面重复了同一句话，去掉重复内容，点击后发送的问题不变」。不必先替 Creator 找文件或指定实现代码。

## 在哪里检查结果

先看 Creator 的实际回复和修改回执，再检查页面显示、点击后发送的内容、语言切换以及会话保留情况。具体方法见[了解当前工程](/guide/examples/understand-project.md)和[检查修改结果](/guide/examples/verify-results.md)。

:::tip 示例数据说明
本组示例使用本地演示服务与 AG-UI 回放数据验证前端交互；接入真实业务服务后，建议结合实际接口再复核一次。
:::
