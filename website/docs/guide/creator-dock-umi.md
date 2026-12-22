---
title: "Umi 4 开发面板接入"
---

# Umi 4 开发面板接入

这份配置同时接入 **Creator 开发面板**、预览代理和助理的 Tailwind CSS 4 样式。只需修改 Umi 配置，无需新建 `webpack.config.js` 或额外注册 Creator 的 Webpack 插件。

在 **Umi 4.7.49 + Webpack 5** 下，React 18.3.1 和 React 19.1.1 两个工程均通过了开发页面渲染、类型检查和生产构建。React 19 工程还验证了 Creator 初始化、Mock 对话和独立 AG-UI 测试服务的流式回复。

## 安装并配置启动脚本

在 Umi 应用目录（含 `package.json` 的目录）运行：

```sh
pnpm add -D @za38.03/agent-ui-creator
```

在 `package.json` 的 `scripts` 中增加 `dev:creator`，保留原有启动和构建命令：

```json
{ "scripts": { "dev:creator": "agent-ui-creator --port 47833" } }
```

## 配置开发面板

先安装助理的样式构建依赖，下面的 Umi 配置会直接导入 PostCSS 插件。

```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```

将下面的配置合并到工程正在使用的 `.umirc.ts` 或 `config/config.ts`。已有 `extraPostCSSPlugins` 时保留原有插件，`tailwindcss()` 只注册一次。Umi Max 工程沿用 `@umijs/max` 的 `defineConfig` 导入，本次未单独验证 Umi Max。

```ts
import tailwindcss from '@tailwindcss/postcss';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { defineConfig } from 'umi';

const development = process.env.NODE_ENV === 'development';
const creatorUrl = 'http://127.0.0.1:47833';
const workspaceId = createHash('sha256').update(realpathSync(process.cwd())).digest('hex');
const creatorProxy = {
  target: creatorUrl,
  changeOrigin: true,
  headers: { origin: creatorUrl, 'x-agent-ui-workspace-id': workspaceId },
};

export default defineConfig({
  esbuildMinifyIIFE: true,
  mfsu: false,
  extraPostCSSPlugins: [tailwindcss()],
  scripts: [
    // 保留已有脚本
    ...(development ? [{
      src: `${creatorUrl}/dock-client.js`,
      defer: true,
      'data-creator-workspace': workspaceId,
    }] : []),
  ],
  proxy: {
    ...(development ? {
      '/__agent-ui/agent-proxy': creatorProxy,
      '/__agent-ui/backend': creatorProxy,
      '/__agent-ui/mock-data': creatorProxy,
      '/__agent-ui/mock': creatorProxy,
    } : {}),
    // 保留已有业务代理，例如 ...proxy[REACT_APP_ENV || 'dev'],
  },
});
```

- 若已有按环境选择的业务代理，将原来的值用展开语法合并到同一个 `proxy` 对象中。让 Creator 规则排在 `/` 等宽泛规则之前，保留四条请求的原始路径。
- `workspaceId` 让面板和代理指向同一工程。从 Umi 应用目录启动开发服务，并在 Creator 中选择这个目录。若从 monorepo 根目录启动，请将 `process.cwd()` 换成应用目录的绝对路径。
- 如果修改端口，同步修改 `dev:creator` 和 `creatorUrl`。Umi 配置项可查阅官方的 [scripts](https://umijs.org/docs/api/config/#scripts) 和 [proxy](https://umijs.org/docs/api/config/#proxy)。

## 启动并挂载助理

1. 运行 `pnpm dev:creator`，保持终端运行。另开终端运行 Umi 工程原有的开发命令，例如 `pnpm dev`。
2. 打开 **Umi 开发地址**，点击右上角的 **Creator Agent**，[选择工程和模板](/start/#选择工程)，按面板提示安装工程依赖并完成初始化。
3. 在已有页面或布局中[挂载助理组件](/development/react#挂载到业务页面)。上面的配置已包含 [Umi 4 样式配置](/development/react#umi-4-样式配置)，无需重复添加。
4. 按 [Mock 启动与连接](/mock/getting-started)选择 **使用示例 Agent**，在助理中发送一条消息，确认能收到回复。再运行原有生产构建命令，确认助理样式完整，生产页面没有 Creator 按钮，也不加载 `dock-client.js`。

## 为什么要设置这两个选项

两个测试工程使用 Umi 默认配置时都出现了以下问题，因此示例直接启用了对应设置。

| 配置 | 实测效果 |
| --- | --- |
| [`mfsu: false`](https://umijs.org/docs/api/config/#mfsu) | 挂载助理时，开发页面报 `useRef` 错误并白屏。关闭 MFSU 预编译后，助理正常显示。开发服务启动可能变慢。 |
| [`esbuildMinifyIIFE: true`](https://umijs.org/docs/api/config/#esbuildminifyiife) | 生产构建报 `[esbuildHelperChecker] Found conflicts in esbuild helpers`。按 Umi 提示启用此选项后，构建通过，生产页面保留助理且未加载 Creator。 |
