# 创建自定义插件

需要新增可独立启停并可配置到任意插槽的业务模块时，按以下步骤创建自定义插件（以下路径均相对于 `src/agent-ui/`）。

> 若仅需调整官方插件的样式、Props 或替换其 UI，可直接编辑 `plugins/<id>/index.tsx`，无需新建插件（见[定制官方插件](/development/component-customization.md)、[启用与替换插件](/development/enable-and-replace-plugins.md)）。

## 1. 创建插件文件

在 `plugins/ticket-actions/` 目录下新建以下 3 个文件：

**1. `manifest.json`（声明插件身份）**

```json
{
  "id": "ticket-actions",
  "name": "Ticket actions",
  "description": "工单快捷操作",
  "version": "0.0.1"
}
```

- `id` 不可与官方插件重名；仅当需要配置到某个父插件的受限子插槽时，才需补充 `capabilities` 字段以匹配目标插槽要求（见[官方插槽地图](/reference/slot-map.md)）。

**2. `index.tsx`（实现 React 组件）**

```tsx
export function TicketActions() {
  return (
    <div style={{ padding: 12 }}>
      工单插件已接入
    </div>
  );
}
```

组件内可直接调用 [`useConversation`](/reference/use-conversation.md)、[`useComposer`](/reference/use-composer.md)、[`usePluginActions`](/reference/use-plugin-actions.md) 等 Hook 读取会话状态或触发操作，并支持使用项目现有的 UI 组件库（如 Ant Design）。

**3. `definition.ts`（绑定 manifest 与组件）**

```ts
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { TicketActions } from './index';
import manifest from './manifest.json';

export const ticketActionsPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  Component: TicketActions,
};

export default ticketActionsPlugin;
```

## 2. 在 `app-ui.json` 中配置实例

在 `app-ui.json` 目标区域的 `slot.plugins`（或父插件的 `slots.<插槽名>`）中添加插件实例：

```json
{
  "type": "slot",
  "plugins": [
    { "pluginId": "ticket-actions" }
  ]
}
```

> 若为不占据独立布局区域的后台服务或消息渲染插件，请配置到顶层 `applicationPlugins` 数组。

## 3. 同步插件注册表 \{#4-插件注册与验证}

新增插件或修改 `manifest.json` / `definition.ts` 后，需更新 `plugins/registry.generated.ts`。支持以下两种方式：

- **通过 Creator 同步**：在 Creator 面板中发送 `/sync`。
- **通过命令行脚本同步**：在工程根目录新建 `scripts/sync-agent-ui.mjs`（仅需创建一次）：

```js
import { synchronizeAgentUIPluginRegistry } from '@za38.03/agent-ui-creator/project/dev';

console.log(await synchronizeAgentUIPluginRegistry(process.cwd()));
```

执行脚本：

```sh
node scripts/sync-agent-ui.mjs
```

刷新页面即可看到新插件生效；将实例设为 `"enabled": false` 可验证隐藏行为。

***

## 进阶：向其他插件提供方法或状态 \{#5-向其他插件提供方法}

需要向其他插件暴露方法（如 `select(id)`）或共享状态时，应通过 **Service** 机制注册。请勿在模块顶层维护全局单例，以免多助手场景下状态相互干扰。

### 1. 定义服务（`services/ticket-selection.ts`）

```ts
import type { UIPluginObservableService } from '@za38.03/agent-ui-plugins/contracts';

export const TICKET_SELECTION_SERVICE = 'project.ticket-selection';

export interface TicketSelectionService
  extends UIPluginObservableService<{ selectedId: string | null }> {
  select(id: string): void;
  clear(): void;
}

export function createTicketSelectionService(): TicketSelectionService {
  let snapshot: { selectedId: string | null } = { selectedId: null };
  const listeners = new Set<() => void>();

  function update(selectedId: string | null) {
    if (snapshot.selectedId === selectedId) return;
    snapshot = { selectedId };
    listeners.forEach(fn => fn());
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    select: id => update(id),
    clear: () => update(null),
  };
}
```

> 若仅暴露无状态方法，可省略 `getSnapshot` 与 `subscribe` 实现。

### 2. 在提供方 `definition.ts` 中注册

```ts
export const ticketActionsPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  Component: TicketActions,
  provides: [TICKET_SELECTION_SERVICE],
  setup({ services }) {
    return services.provide(TICKET_SELECTION_SERVICE, createTicketSelectionService());
  },
};
```

### 3. 在提供方或消费方组件中读写

消费方需在自身的 `definition.ts` 中声明依赖：`inject: [TICKET_SELECTION_SERVICE]`（强依赖）或 `optionalInject: [TICKET_SELECTION_SERVICE]`（可选依赖），并重新同步注册表。

```tsx
import { usePluginService } from '@za38.03/agent-ui-plugins';
import { TICKET_SELECTION_SERVICE, type TicketSelectionService } from '../../services/ticket-selection';

const EMPTY = { selectedId: null };

export function TicketActions() {
  const selection = usePluginService<TicketSelectionService>(TICKET_SELECTION_SERVICE);
  const selectedId = usePluginService(selection, s => s.selectedId, EMPTY);

  return (
    <div>
      <span>当前工单：{selectedId ?? '未选择'}</span>
      <button type="button" onClick={() => selection?.select('T-1042')}>选中 T-1042</button>
      <button type="button" onClick={() => selection?.clear()}>清除</button>
    </div>
  );
}
```

- 提供方可直接读取自身 `provides` 的服务，无需将该服务重复写入自身的 `inject`。
- `usePluginService` 的第三个参数（fallback）应定义在组件外部，以保持引用稳定。
- 完整用法见 [`usePluginService`](/reference/use-plugin-service.md) 与[跨插件通信与取数](/development/plugin-interaction.md)。
