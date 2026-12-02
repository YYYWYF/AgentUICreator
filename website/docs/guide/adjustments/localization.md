---
title: "语言与文案定制"
---

# 语言与文案定制

本例以招行 AI 工作台为例，演示如何启用中英文切换并修改输入框的双语提示文案。

## 启用语言切换

在 Creator 输入 `/enable locale`，选择「切换界面语言」，并让 Creator 将开关放在主题切换所在的同一操作区，即可支持中英文实时切换。

## 本次怎么说

> 请修改当前工程 application/locales.ts 中已有的中英文覆盖：composer.placeholder 和 composer.input 两个字段，中文都设为“请输入你的业务问题”，英文都设为“Ask a business question”。该文件的完整位置是 src/agent-ui/application/locales.ts。保留已有小招名称、欢迎语和推荐问题，保留当前语言切换、草稿、输入和发送行为，不改布局。直接完成这两处文案覆盖并校验。

:::tip 提问小技巧
也可以不指定具体字段名，直接说明中英文目标文案，并提醒同步更新对应的可访问名称（`aria-label`）。
:::

## Creator 实际怎样处理

Creator 在项目文案文件中补充了这两个字段的双语覆盖，保留原有名称、欢迎语与推荐问题，修改完成并通过校验：

![输入文案修改完成后的回执。](/images/guide/examples/20261106/locale-reply.jpg)

## 页面效果

中文占位提示与可访问名称更新为「请输入你的业务问题」：

![中文输入提示，右侧会话列表保持不变。](/images/guide/examples/20261106/locale-chinese.jpg)

切换英文后更新为「Ask a business question」：

![英文输入提示与对应英文欢迎内容。](/images/guide/examples/20261106/locale-english.jpg)

在中英文之间切换时，输入框中尚未发送的草稿与当前会话都会保留，业务工作台自身的界面语言不受影响；已生成的回复正文不会被自动翻译。

需要自己编写代码时，见[语言与文案](/development/localization)。
