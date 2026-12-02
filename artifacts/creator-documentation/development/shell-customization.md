# 自定义 Shell

Shell 是助手最外层的容器，负责悬浮按钮、面板尺寸、定位、动画和展开收起。**直接编辑 `src/agent-ui/application/shell/` 下的组件和 CSS 即可**，npm 升级不会覆盖。

## 1. 外壳文件位置

初始化仅生成当前形态对应的外壳文件：

| 形态   | 文件位置（`src/agent-ui/` 下）                                      |
| ---- | ------------------------------------------------------------ |
| 悬浮助手 | `application/shell/AssistantShell.tsx`、`assistant-shell.css` |
| 嵌入式  | `application/shell/EmbeddedShell.tsx`、`embedded-shell.css`   |
| 工作台  | `application/shell/PlatformShell.tsx`、`platform-shell.css`   |

如需替换为自定义外壳组件，在 `application/project-config.tsx` 中更新 `createAgentUIProject({ Shell: MyShell })`。

## 2. Shell 接口 \{#2-shell-接口}

类型从 `@za38.03/agent-ui-runtime/ui` 导入（`AgentUIShellProps`）：

| 属性                    | 说明                                                       |
| --------------------- | -------------------------------------------------------- |
| `children`            | Runtime 渲染的内部界面；**收起面板时用 `hidden` 隐藏而不要卸载**，以保持后台生成继续运行。 |
| `surfaceRef`          | 挂在可见内容容器上，供 Runtime 观察实际容器尺寸；面板收起时置为 `undefined`。        |
| `assistantPanelWidth` | 业务页面传入的可选面板宽度（px）。                                       |

## 3. 悬浮外壳最小示例

<figure className="plugin-preview">

![业务页面右侧展开的悬浮助手面板](/images/agent-ui/layout-assistant.jpg)

<figcaption>悬浮助手示例：右下角入口控制面板展开与收起。</figcaption>
</figure>

```tsx
// src/agent-ui/application/shell/AssistantShell.tsx
import { useState, type CSSProperties } from 'react';
import type { AgentUIShellProps } from '@za38.03/agent-ui-runtime/ui';
import './assistant-shell.css';

export function AssistantShell({
  children,
  surfaceRef,
  assistantPanelWidth = 416,
}: AgentUIShellProps) {
  const [open, setOpen] = useState(false);

  return (
    <section
      className="project-assistant-shell"
      style={{ '--project-assistant-width': `${assistantPanelWidth}px` } as CSSProperties}
    >
      {/* 用 hidden 隐藏而非条件渲染，关闭面板时后台生成不会中断 */}
      <div className="project-assistant-panel" ref={open ? surfaceRef : undefined} hidden={!open}>
        {children}
      </div>
      <button className="project-assistant-trigger" type="button" onClick={() => setOpen(v => !v)}>
        {open ? '收起助手' : '打开助手'}
      </button>
    </section>
  );
}
```

### 配套 CSS 示例（`assistant-shell.css`）

```css
@layer components {
  .project-assistant-panel {
    position: fixed;
    right: 16px;
    bottom: 80px;
    z-index: 1000;
    width: min(var(--project-assistant-width, 416px), calc(100vw - 32px));
    height: min(640px, calc(100dvh - 96px));
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: var(--card);
    color: var(--card-foreground);
  }
  .project-assistant-panel[hidden] {
    display: none;
  }
  .project-assistant-trigger {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 1000;
    padding: 12px 16px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--card);
    color: var(--card-foreground);
    cursor: pointer;
  }
}
```

## 4. 嵌入式外壳最小示例

<figure className="plugin-preview">

![业务编辑器右侧容器中的嵌入式助手](/images/agent-ui/layout-embedded.jpg)

<figcaption>嵌入式助手填满业务容器分配的空间。</figcaption>
</figure>

```tsx
import type { AgentUIShellProps } from '@za38.03/agent-ui-runtime/ui';

export function EmbeddedShell({ children, surfaceRef }: AgentUIShellProps) {
  return (
    <section ref={surfaceRef} style={{ height: '100%', minHeight: 0, minWidth: 0 }}>
      {children}
    </section>
  );
}
```

> 业务容器需要有明确高度（例如 `100dvh` 或 flex/grid 剩余高度），否则内部消息列表无法正常滚动。
