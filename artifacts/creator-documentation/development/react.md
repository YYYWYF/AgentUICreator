# React 工程接入

先在现有 React 工程中完成[初始化](/start/index.md)。以下假设源码位置为 `src/agent-ui`，**实际导入路径以 Creator 面板中的「查看接入方法」为准**。

**按下面 4 步完成接入；第 3 步只需切换到你工程对应的构建工具标签页。**

React 16/17 或需要保留 Node 16 的宿主，请使用[独立源码子工程接入](/development/legacy-react.md)。

## 第 1 步：挂载到业务页面 \{#挂载到业务页面}

新建 `src/AssistantPage.tsx`，再在业务页面（如 `src/App.tsx`）中导入并渲染 `<AssistantPage />`：

```tsx
import { Agent } from './agent-ui';

export function AssistantPage() {
  return (
    <section style={{ height: '100dvh', minHeight: 0 }}>
      <Agent locale="zh-CN" endpoint="/api/agent" />
    </section>
  );
}
```

- **工作台模板**：放入业务内容区即可；如果页面已有顶部导航栏，将高度改为剩余内容区高度（如 `calc(100dvh - 56px)`），在 flex/grid 父容器下加 `minHeight: 0` 以保证内部消息区正常滚动。
- **嵌入式模板**：宽高完全由宿主容器决定。
- **悬浮助手模板**：自带右下角悬浮入口，无需额外预留占位区域。各形态尺寸说明见[模板选择](/start/index.md#选择模板和源码位置)。

## 第 2 步：核对工程依赖与样式入口 \{#工程依赖与样式}

- **React 版本**：支持 `>=18 <20`（React 与 React DOM 版本保持一致），工程原有的 UI 库（如 Ant Design）和样式方案完全保留。
- **依赖安装**：初始化时只需先装 Creator，它会列出待补充的包并由你确认后写入 `package.json`，再按工程包管理器手动安装即可。


生成的 `<Agent />` 已自动导入项目样式入口 `src/agent-ui/styles.css`（内部包含 `@za38.03/agent-ui-plugins/styles-base.css` 与 `@source` 扫描范围）。**直接保留这份入口即可，无需在业务全局 CSS 里重复写 `@import "tailwindcss"`，也无需新增 `tailwind.config.js`。**

## 第 3 步：按构建工具配置样式 \{#按构建工具配置样式}

生成的模板界面使用 Tailwind CSS 4 构建样式，请切换到你的工程使用的构建工具，合并配置后重启开发服务：


**Vite**

### Vite 样式配置 \{#vite-样式配置}
1. 安装样式构建依赖：
```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/vite@4.3.3
```
2. 在 `vite.config.ts` 中导入并加入 `tailwindcss()`（放在开发条件分支之外，开发和生产都需要）：
```ts
import tailwindcss from '@tailwindcss/vite';

// 在已有 plugins 数组中加入 tailwindcss()
const plugins: PluginOption[] = [react(), tailwindcss()];
```
保留工程原有插件、代理和其他选项，完成后直接跳到[第 4 步检查样式与构建](#验证)。


**Umi 4**

### Umi 4 样式配置 \{#umi-4-样式配置}
1. 安装样式构建依赖：
```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```
2. 在已有的 `.umirc.ts` 或 `config/config.ts` 中导入插件，并将 `tailwindcss()` 加入 [extraPostCSSPlugins](https://umijs.org/docs/api/config/#extrapostcssplugins)：
```ts
import tailwindcss from '@tailwindcss/postcss';
import { defineConfig } from 'umi';

export default defineConfig({
  // 保留其余 Umi 配置
  extraPostCSSPlugins: [tailwindcss()],
});
```
保留已有插件，避免重复注册 Tailwind。使用 Umi Max 时沿用工程原有的 `defineConfig` 导入。样式插件在开发和生产构建中都要启用，放在 [Creator 开发面板](/guide/creator-dock-umi.md)的开发条件之外。完成后跳到[第 4 步检查样式与构建](#验证)。


**Rsbuild**

### Rsbuild 样式配置 \{#rsbuild-样式配置}
1. 安装样式构建依赖：
```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```
2. 在工程根目录的 `postcss.config.mjs` 中加入 `@tailwindcss/postcss`（已有配置时合并保留原有插件）：
```js
export default {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};
```
Rsbuild 已内置 PostCSS 支持，无需额外配置 Webpack loader。完成后跳到[第 4 步检查样式与构建](#验证)。


**Webpack 5**

### Webpack 5 样式配置 \{#webpack-5-样式配置}
1. 安装样式构建依赖：
```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```
2. 在工程已有 CSS rule 的 `postcss-loader` 中显式配置 `@tailwindcss/postcss`（以下以 CommonJS + `style-loader` 为例）：
```js
{
  test: /\.css$/i,
  use: [
    'style-loader',
    {
      loader: 'css-loader',
      options: {
        importLoaders: 1,
        // 保留已有的 CSS Modules 等选项
      },
    },
    {
      loader: 'postcss-loader',
      options: {
        postcssOptions: {
          config: false,
          plugins: [
            require('@tailwindcss/postcss')(),
            // 按原顺序合并已有的其他 PostCSS 插件
          ],
        },
      },
    },
  ],
}
```
配置要点：
- `@tailwindcss/postcss` 是 **PostCSS 插件**，不要放到 Webpack 顶层 `plugins` 数组里。
- 复用已有 `.css` 规则，不要新增重复匹配规则；如果 `src` 和 `node_modules` 分开配置了 CSS rule，两条链都需要加上。
- 已有 Less / Sass 规则保持原样，不需要把 Agent 样式入口改成 `.less` / `.scss`。
- 生产构建如有 CSS 提取 loader（如 `MiniCssExtractPlugin.loader`），继续保留即可。


**CRACO / CRA**

### CRACO / CRA 样式配置 \{#craco--cra-样式配置}
1. 安装样式构建依赖：
```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```
2. 在已有 `craco.config.js` 的返回对象中合并 `style.postcss.loaderOptions`（CRA 内置 PostCSS 默认不自动读取外部 `postcss.config.*`，需按如下写法显式注入）：
```js
style: {
  postcss: {
    loaderOptions: (options) => {
      const configured = options.postcssOptions;
      const postcssOptions = typeof configured === 'function'
        ? configured()
        : configured ?? {};
      const configuredPlugins = postcssOptions.plugins;
      const plugins = typeof configuredPlugins === 'function'
        ? configuredPlugins()
        : configuredPlugins ?? [];
      return {
        ...options,
        postcssOptions: {
          ...postcssOptions,
          config: false,
          plugins: [...plugins, require('@tailwindcss/postcss')()],
        },
      };
    },
  },
},
```
合并时保留原有 `style`、`webpack`、`devServer` 配置；样式配置同时用于开发和生产，放在 Creator 的开发分支之外。若工程此前装过旧版 `tailwindcss` PostCSS 插件，请统一替换为 `@tailwindcss/postcss` 避免重复执行。
:::warning TypeScript 版本提示
当前依赖类型声明需要较新的 TypeScript 版本（推荐 5.x）。老版本（如 TypeScript 4.9）可能因无法解析上游类型语法导致编译报错（即使开启 `skipLibCheck: true`）；CRA 5 工程接入时请一并检查工程的 TypeScript 版本并执行类型检查。
:::


## 第 4 步：检查页面与生产构建 \{#验证}

配置完成后重启开发服务，确认助理布局、输入框、按钮与主题样式均已生效；再运行工程原有的生产构建命令，确认生产产物同样包含完整样式（生产构建不依赖 Creator）。

:::tip 样式部分缺失时快速排查

1. 在浏览器 Network / Elements 中检查加载出的 CSS：若原样残留 `@theme`、`@source` 或 `@tailwind utilities`，说明对应文件未经过 Tailwind 编译。
2. 检查该 CSS 实际命中的 loader 链，Webpack 工程如复用旧缓存，清理构建缓存后重启。
3. 检查业务页面全局样式（如裸 `button`、`main` 选择器）是否覆盖了助理内部样式。
   :::

### 构建工具官方文档参考

- [Rsbuild 的 PostCSS 接入说明](https://rsbuild.rs/guide/styling/tailwindcss)
- [Tailwind 的 PostCSS 配置](https://tailwindcss.com/docs/installation/using-postcss)
- [Webpack 的 postcss-loader](https://webpack.js.org/loaders/postcss-loader/)
- [CRACO 的 PostCSS 配置](https://craco.js.org/docs/configuration/style/#stylepostcss)

***

### 下一步

- 连接后端接口：[连接 AG-UI 服务](/development/connect-agent.md)（还没有后端时先用 [Mock 服务](/mock/index.md) 验证）
- 配置主题、文案与业务参数：[Agent 配置示例](/development/agent-options.md)
- 用业务按钮控制助手：[用业务页面控制 Agent](/development/react-host-control.md)


- 同页多助手或同助手切多个工作流：[多 Agent 与工作流入口](/development/multiple-agents.md)（仅显式新建会话才生成新 `threadId`，切换显隐或工作流会继续当前会话）
