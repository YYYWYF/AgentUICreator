---
title: "Umi 4 开发面板接入"
---

# Umi 4 开发面板接入

在 Umi 4（Webpack 5）工程中，按以下步骤接入 **Creator 开发面板**、预览代理和助理的 Tailwind CSS 4 样式。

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

安装助理的样式构建依赖。

```sh
pnpm add -D tailwindcss@4.3.3 @tailwindcss/postcss@4.3.3 postcss@8.5.28
```

将下面的配置合并到工程正在使用的 `.umirc.ts` 或 `config/config.ts`。保留 `extraPostCSSPlugins` 中已有的插件，`tailwindcss()` 只注册一次。Umi Max 工程沿用 `@umijs/max` 的 `defineConfig` 导入。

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
- 从 Umi 应用目录启动开发服务，并在 Creator 中选择同一目录。若从 monorepo 根目录启动，请将 `process.cwd()` 换成应用目录的绝对路径。
- 如果修改端口，同步修改 `dev:creator` 和 `creatorUrl`。Umi 配置项可查阅官方的 [scripts](https://umijs.org/docs/api/config/#scripts) 和 [proxy](https://umijs.org/docs/api/config/#proxy)。

## 启动并挂载助理

1. 运行 `pnpm dev:creator`，保持终端运行。另开终端运行 Umi 工程原有的开发命令，例如 `pnpm dev`。
2. 打开 **Umi 开发地址**，点击右上角的 **Creator Agent**，[选择工程和模板](/start/#选择工程)，按面板提示安装工程依赖并完成初始化。
3. 在已有页面或布局中[挂载助理组件](/development/react#挂载到业务页面)。上面的配置已包含 [Umi 4 样式配置](/development/react#umi-4-样式配置)，无需重复添加。
4. [连接 AG-UI 服务](/development/connect-agent)，或在开发面板中[使用示例 Agent](/mock/getting-started)。
