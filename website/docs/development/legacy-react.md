---
title: "旧版 React / Node 宿主"
---

# 旧版 React / Node 宿主

React 16/17 和 Node 16 工程可以通过本地构建的 `<agent-ui>` 使用 Agent UI。业务工程保留现有依赖；Creator 与独立 Agent UI 工程使用另一套受支持的新版 Node。

## 安装开发工具

在单独终端使用 Node 22，在业务工程之外创建工具目录，再安装 Creator 及其工具端依赖，例如：

```sh
mkdir agent-ui-tools
cd agent-ui-tools
npm init -y
npm install @za38.03/agent-ui-creator react@19.1.1 react-dom@19.1.1 vite@6.4.5
npx agent-ui-creator --project /path/to/legacy-host --port 47833
```

将 `/path/to/legacy-host` 换成实际路径；Windows 使用本机路径并给含空格的参数加引号。使用的新版 Node 需在安装、启动 Creator 和构建 Agent UI 时持续生效。业务终端继续使用 Node 16。无需把 Creator 安装到旧宿主，也无需用新版 Node 重装宿主依赖。

在宿主开发页面的 HTML 中加入以下开发期脚本，即可打开独立 Creator 提供的面板：

```html
<script src="http://127.0.0.1:47833/dock-client.js"
        data-creator-url="http://127.0.0.1:47833"
        data-creator-locale="zh-CN"></script>
```

只在开发环境加载它，生产页面不依赖本地 Creator。若宿主有 CSP，按业务规则允许该本地开发资源。

## 创建独立工程

在 Creator 中选择宿主目录。React 16/17、Vue 和 HTML 宿主会使用独立 Agent UI 子工程流程，默认目录 `agent-ui/`。核对所选插件源码及依赖后确认创建。插件完整实现、Shell、应用层和桥接均保存在本地；Core、Renderer、Runtime 和共享 Context 保留 npm 唯一实例。

在新版 Node 终端进入独立工程并运行其 `dev` 脚本，等待首次构建完成，再点击接入指引，选择页面并确认方案。React 16 的包装组件使用普通 DOM property 和原生事件，不要求 Hooks 或 React 19 自定义元素支持。它加载 `/agent-ui.js`，不会把子工程源码加入宿主编译。

## 日常开发

在新版 Node 终端进入 `agent-ui/`，运行其 `dev` 脚本，例如 `npm run dev`。一个命令提供 Agent UI 独立预览、监听构建和自动更新宿主 JS。业务页面继续用自己的旧版 Node 启动。业务服务器是否自动刷新取决于它是否监听静态资源；未监听时刷新页面即可。

正式发布在独立工程运行 `build` 脚本，再随业务工程部署更新后的 `public/agent-ui.js`。浏览器需要现代 Web Component 能力；宿主 React 版本低不代表支持旧浏览器。

仅消费别人构建好的 JS 时，宿主无需安装新版 Node；要在本地运行 Creator 或重新构建源码时才需要新版 Node。
