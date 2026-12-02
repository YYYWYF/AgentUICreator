# 工程结构与修改入口

初始化后，Agent UI 相关代码会生成在工程源码目录下（默认为 `src/agent-ui/`），随业务工程一并开发、构建与部署。

## 目录结构

```text
src/agent-ui/
├── index.ts                         # 对外导出 <Agent />，供业务页面导入
├── app-ui.json                      # 布局树与插件组合配置（位置、尺寸、顺序、启停）
├── styles.css                       # 主题变量与项目样式覆盖
├── application/
│   ├── Agent.tsx                    # 工程封装的 <Agent /> 组件
│   ├── locales.ts                   # 官方中英文文案覆盖（欢迎语、按钮文案等）
│   ├── project-config.tsx           # 组装布局、插件目录与外壳配置
│   └── shell/                       # 当前形态的外壳组件与 CSS（悬浮 / 工作台 / 嵌入式）
├── plugins/
│   ├── registry.generated.ts        # 自动生成的插件注册表（请勿手动编辑）
│   └── <插件ID>/
│       ├── index.tsx                # 组件定制入口（Props、样式、组合或替换实现）
│       ├── definition.ts            # 插件定义（服务声明、消息渲染器等）
│       └── manifest.json            # 插件 ID、能力与插槽元数据
└── services/
    ├── conversations/data-source.ts # 历史会话接口实现（list / get / delete 等）
    └── hooks/useConversations.ts    # 供插件读取会话状态的 React Hook
```

> 工程根目录的 `.agent-ui/` 仅用于存放 Creator 与本地开发工具元信息，不参与生产构建与运行。

## 修改入口说明

**基本原则：布局与插件组合在 JSON 中配置，组件外观与交互在代码中实现。**

- **区域尺寸、插件顺序与启停** → 编辑 `app-ui.json`（见[布局与插件组合](/development/layout-and-composition.md)）。
- **组件 Props、局部样式、业务扩展或替换官方实现** → 编辑 `plugins/<插件ID>/index.tsx`（见[定制官方插件](/development/component-customization.md)、[启用与替换插件](/development/enable-and-replace-plugins.md)）。
  - 官方插件默认从 npm 包引入实现，`index.tsx` 为项目自有的薄封装入口，升级依赖不会被覆盖。
- **悬浮入口、面板容器与展开收起动效** → 编辑 `application/shell/`（见[自定义 Shell](/development/shell-customization.md)）。
- **主题色与全局样式变量** → 编辑 `styles.css`（见[主题与样式](/development/theme-and-styling.md)）。
- **欢迎语与提示文案** → 编辑 `application/locales.ts`（见[语言与文案](/development/localization.md)）。
- **业务后端服务** → 历史会话编辑 `services/conversations/data-source.ts`；附件、评价、自定义 `fetch` 等建议在 `services/` 下维护，再通过 `<Agent />` Props 传入（见[业务服务接入总览](/development/service-integration.md)）。

## 注册表同步时机

- **编辑 `plugins/<id>/index.tsx`、`styles.css`、`locales.ts`、`services/`**：保存即生效，**无需**同步注册表。
- **在 `app-ui.json` 中增删插件，或修改 `manifest.json` / `definition.ts`**：需运行同步脚本或执行 Creator `/sync` 更新 `plugins/registry.generated.ts`（见[启用与替换插件](/development/enable-and-replace-plugins.md)）。

修改完成后，沿用工程现有的 `dev`、`typecheck`、`test` 与 `build` 脚本进行验证。
