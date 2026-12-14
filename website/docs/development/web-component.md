---
title: "HTML 与其他框架嵌入"
---

# HTML 与其他框架嵌入

Agent UI 在独立 React 工程中开发，构建为包含 React、Runtime、插件与 Shadow DOM 样式的 ESM 文件 `agent-ui.js`。业务页面只加载此文件，无需编译 React 源码。

## 本地工程

通过 Creator 创建关联工程，确认所选插件源码和依赖后，插件实现、桥接与构建配置保存在用户本地。默认位置是 `agent-ui/`。已有 React Agent UI 工程可以安装 `web-component-bridge` 资源；添加方式见 [Vue 工程](./vue#定制-react-产物接入)。

Creator 和独立工程使用受支持的新版 Node。Vue、HTML 或旧版 React 宿主可以保留自己的 Node 与框架版本，见[旧版宿主](./legacy-react)。

## 加载本地构建资源

构建得到 `dist/agent-ui-web-component/agent-ui.js`。关联工程会更新宿主的 `public/agent-ui.js`，其他部署方式将文件放到自己的静态目录。

```html
<script type="module" src="/agent-ui.js"></script>
<style>agent-ui { display: block; height: 520px; }</style>
<agent-ui endpoint="/api/agent" locale="zh-CN" theme="light"></agent-ui>
```

子目录部署时调整资源 URL。同一页面加载一份实现。宿主控制挂载区域大小；展示形态来自独立工程选择的 Shell。

需要监听首次就绪事件或传对象配置时，在模块加载后先绑定监听，再插入元素：

```js
await import('/agent-ui.js');
const element = document.createElement('agent-ui');
element.addEventListener('agent-ready', event => console.log(event.detail.threadId));
element.config = { endpoint: '/api/agent', locale: 'zh-CN' };
document.querySelector('#assistant-container').append(element);
```

页面需先准备带宽高的 `#assistant-container`。业务页面卸载时移除监听并调用 `element.remove()`。

## 开发、发布与升级

在新版 Node 终端进入独立工程，运行 `dev` 脚本（例如 `pnpm dev`）。同一个进程提供独立预览、监听构建和成功产物同步；源码修改后不需要重复点击构建。构建失败时宿主继续使用上一次成功的文件，源码已变化或宿主文件被手改时不会覆盖。

正式发布运行独立工程的 `build` 脚本，然后按宿主原有流程发布静态资源。普通开发和构建无需 Creator。生产发布沿用宿主的资源版本与缓存策略；仅升级 npm 包不会替换线上文件。

升级 Core、Renderer、Runtime、Plugins 后，单独审阅本地插件实现的同步；应用层、桥接、业务配置与 Shell 保留。

配置与事件见 [`<agent-ui>` API](/reference/web-component)。组件要求现代 Custom Elements 与 Shadow DOM 浏览器能力。
