# 手动修改插件：样式与业务逻辑

官方插件默认从 npm 包引入实现，并在项目目录中生成薄封装入口 `src/agent-ui/plugins/<插件ID>/index.tsx`。直接编辑该文件即可完成大多数定制，修改保存即生效，且 npm 依赖升级不会覆盖项目入口。

> 如需使用自有组件库完全替换官方 UI，见[原地替换官方插件](/development/enable-and-replace-plugins.md#原地替换官方插件)。

## 1. 配置 Props 与局部样式 \{#3-插件样式定制}

打开 `src/agent-ui/plugins/composer/index.tsx`，透传 `{...props}` 并覆盖所需属性：

```tsx
// src/agent-ui/plugins/composer/index.tsx
import { ConversationComposerPlugin as Composer } from '@za38.03/agent-ui-plugins/composer';
import type { ComponentProps } from 'react';
import './composer.css';

export function ConversationComposerPlugin(props: ComponentProps<typeof Composer>) {
  return (
    <Composer
      {...props}
      rows={3}
      maxLength={2000}
      className={['project-composer-form', props.className].filter(Boolean).join(' ')}
      inputProps={{
        ...props.inputProps,
        minRows: 3,
        maxRows: 8,
        style: { ...props.inputProps?.style, fontSize: 16 },
      }}
    />
  );
}
```

```css
/* src/agent-ui/plugins/composer/composer.css */
.project-composer-form {
  --composer-radius: 12px;
  --composer-padding: 12px;
  --composer-bg: var(--color-card);
}
```

- <span id="新增业务文案"></span>覆盖官方内置文案（如输入框占位符），请编辑 `src/agent-ui/application/locales.ts`（见[语言与文案](/development/localization.md#新增业务文案)）。
- 调整全局主题色与 CSS 变量见[主题与样式](/development/theme-and-styling.md)。

## 2. 定制图表或工具结果卡片 \{#已有结果的渲染定制}

以图表插件 `src/agent-ui/plugins/chart-message/index.tsx` 为例，保留 `name: 'chart'` 即可通过公开 Props 定制渲染：

```tsx
// src/agent-ui/plugins/chart-message/index.tsx
import './style.css';
import { CanonicalChartMessage, defineDataMessageUI } from '@za38.03/agent-ui-plugins';

export const chartMessageUI = defineDataMessageUI<unknown>({
  name: 'chart',
  render: props => (
    <CanonicalChartMessage
      {...props}
      formatValue={value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)}
      styles={{ bar: { borderRadius: 4 } }}
    />
  ),
});
```

更多属性见[图表插件](/plugins/chart-message.md)与[工具调用卡片](/plugins/tool-result.md)；新增自定义事件卡片见[自定义 AG-UI 事件](/development/custom-ag-ui-events.md)。

## 3. 扩展业务按钮与接口调用

以下示例在输入框上方增加“获取草稿”按钮，调用业务接口后通过 `useComposer()` 回填草稿：

```tsx
// src/agent-ui/plugins/composer/index.tsx
import { useState, type ComponentProps } from 'react';
import { ConversationComposerPlugin as Composer } from '@za38.03/agent-ui-plugins/composer';
import { useComposer } from '@za38.03/agent-ui-plugins';
import { useAgentRuntime } from '@za38.03/agent-ui-runtime';

function DraftButton() {
  const composer = useComposer();
  const threadId = useAgentRuntime(s => s.conversation.id);
  const [loading, setLoading] = useState(false);

  async function loadDraft() {
    setLoading(true);
    try {
      const res = await fetch('/api/draft-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId }),
      });
      const data = await res.json();
      if (data?.prompt) composer.setText(data.prompt);
    } finally {
      setLoading(false);
    }
  }

  return (
    <button type="button" disabled={loading || composer.isRunning} onClick={() => void loadDraft()}>
      {loading ? '获取中…' : '获取草稿'}
    </button>
  );
}

export function ConversationComposerPlugin(props: ComponentProps<typeof Composer>) {
  const threadId = useAgentRuntime(s => s.conversation.id);
  return (
    <div>
      <DraftButton key={threadId} />
      <Composer {...props} rows={3} />
    </div>
  );
}
```

- 在子组件上设置 `key={threadId}` 可在切换会话时重置局部状态（请勿在 `<Agent />` 上设置 `key`）。
- 避免拦截破坏原有的 `onSubmit` 与 Enter 发送链；若业务按钮需要独立启停与排序，建议[新建自定义插件](/development/create-plugin.md)。

## 4. 跨插件共享状态 \{#6-跨插件业务能力共享}

当多个插件需要共享可变状态（例如由发送区下拉框动态控制输入框字数上限）时，通过 Plugin Service 实现，状态按助手实例自动隔离：

**1. 定义服务（`src/agent-ui/services/composer-policy.ts`）：**

```ts
import type { UIPluginObservableService } from '@za38.03/agent-ui-plugins/contracts';

export const COMPOSER_POLICY = 'project.composer-policy';
export const DEFAULT_POLICY = { maxLength: 2000 };

export interface ComposerPolicyService extends UIPluginObservableService<{ maxLength: number }> {
  setMaxLength(value: number): void;
}

export function createComposerPolicy(): ComposerPolicyService {
  let snapshot = DEFAULT_POLICY;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setMaxLength(maxLength) {
      snapshot = { maxLength };
      listeners.forEach(fn => fn());
    },
  };
}
```

**2. 在提供方 `definition.ts` 中注册：**

```ts
provides: [COMPOSER_POLICY],
setup(context) {
  const cleanup = implementation.setup?.(context);
  const unregister = context.services.provide(COMPOSER_POLICY, createComposerPolicy());
  return () => { unregister(); cleanup?.(); };
},
```

**3. 在消费方 `definition.ts` 声明 `optionalInject: [COMPOSER_POLICY]`，在组件中订阅：**

```tsx
const service = usePluginService<ComposerPolicyService>(COMPOSER_POLICY);
const policy = usePluginService(service, s => s, DEFAULT_POLICY);
```

修改 `definition.ts` 中的 `provides`、`inject` 或 `optionalInject` 后，需执行注册表同步（`node scripts/sync-agent-ui.mjs` 或 Creator `/sync`）。

## 5. 源码接管边界

仅当公开 Props、组件组合与[原地替换](/development/enable-and-replace-plugins.md#原地替换官方插件)均无法满足需求（例如必须调整官方组件内部 DOM 结构）时，才通过 Creator 确认接管计划并将对应插件源码提取至 `plugins/<id>/source/`。接管后请仅修改 `source/adapters/`，保持 `source/upstream/` 不变，详见[源码接管与更新参考](/development/source-takeover.md)。
