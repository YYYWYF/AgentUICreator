# `usePluginService`

`usePluginService` 用于在插件组件中消费通过 `definition.ts` 声明依赖（`provides` / `inject` / `optionalInject`）的跨插件共享服务，并支持直接订阅实现了 `UIPluginObservableService` 的可观察服务。

## 导入与签名

```ts
import {
  usePluginService,
  type UIPluginObservableService,
  type UIPluginServiceMap,
} from '@za38.03/agent-ui-plugins';

// 1. 按服务名读取服务实例（需在 definition.ts 声明 provides / inject / optionalInject）
function usePluginService<K extends keyof UIPluginServiceMap & string>(
  name: K,
): UIPluginServiceMap[K] | undefined;
function usePluginService<T = unknown>(name: string): T | undefined;

// 2. 订阅可观察服务（带 selector，Object.is 比较）
function usePluginService<TSnapshot, TValue>(
  service: UIPluginObservableService<TSnapshot>,
  selector: (snapshot: TSnapshot) => TValue,
): TValue;

// 3. 可选服务缺失时使用稳定 fallback 快照
function usePluginService<TSnapshot, TValue>(
  service: UIPluginObservableService<TSnapshot> | undefined,
  selector: (snapshot: TSnapshot) => TValue,
  fallback: TSnapshot,
): TValue;
```

## 最小示例

```tsx
import { usePluginService } from '@za38.03/agent-ui-plugins';
import {
  COMPOSER_POLICY,
  DEFAULT_POLICY,
  type ComposerPolicyService,
} from '../../services/composer-policy';

export function LimitSelector() {
  const service = usePluginService<ComposerPolicyService>(COMPOSER_POLICY);
  const maxLength = usePluginService(service, s => s.maxLength, DEFAULT_POLICY);

  return (
    <select
      value={maxLength}
      disabled={!service}
      onChange={e => service?.setMaxLength(Number(e.currentTarget.value))}
    >
      <option value={1000}>1000 字</option>
      <option value={2000}>2000 字</option>
    </select>
  );
}
```

## 使用规则与约束

| 规则                | 说明                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------- |
| **显式声明依赖**        | 按名称读取服务前，必须在同目录 `definition.ts` 的 `provides`、`inject` 或 `optionalInject` 中声明该服务名，否则运行时报错。 |
| **稳定 `fallback`** | 第 3 个参数 `fallback` 必须定义在模块顶层（如 `Object.freeze({...})`），不要在渲染函数内每次新建对象。                    |
| **服务隔离**          | 每个 `<Agent />` 实例拥有独立的服务容器，在 `setup(context)` 中注册并在清理函数中释放，避免多助手串状态。                      |
| **同步变更**          | 服务变更时必须生成新的 snapshot 引用并通知所有 `subscribe` 监听器，不要原地修改旧快照。                                   |

## 高频实战用法

### 1. 定义并在 `definition.ts` 中注册自定义共享服务

```ts
// plugins/composer/definition.ts
setup(context) {
  const cleanup = implementation.setup?.(context);
  const policy = createComposerPolicy();
  const unregister = context.services.provide(COMPOSER_POLICY, policy);
  return () => {
    unregister();
    policy.dispose();
    cleanup?.();
  };
}
```

### 2. 通过 `UIPluginServiceMap` 模块扩充获得自动类型提示

```ts
declare module '@za38.03/agent-ui-runtime/contracts' {
  interface UIPluginServiceMap {
    'project.composer-policy': ComposerPolicyService;
  }
}
```

声明后，`usePluginService('project.composer-policy')` 会自动推导为 `ComposerPolicyService | undefined`。

## 相关链接

- [手动修改插件：跨插件共享状态](/development/component-customization.md#6-跨插件业务能力共享)
- [`UIPluginDefinition` 与 `setup`](/reference/plugin-definition.md#setup-上下文) · [插件联动与取数](/development/plugin-interaction.md)
