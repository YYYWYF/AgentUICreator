// 保存工作台面板的内容与开关状态，供面板和操作按钮共享。
import type { UIPluginObservableService } from '@za38.03/agent-ui-plugins/contracts';

export const WORKBENCH_PANEL_SERVICE = 'agent-ui.workbench-panel';
export const DEFAULT_WORKBENCH_PANEL_IDS = [] as const;
// 面板状态：是否展开、当前页签，以及仍显示在页签栏中的条目。
export interface WorkbenchPanelSnapshot {
  readonly open: boolean;
  readonly activeItemId: string;
  readonly visibleItemIds: readonly string[];
}
export interface WorkbenchPanelService extends UIPluginObservableService<WorkbenchPanelSnapshot> {
  /** 展开面板并选中指定页签；已关闭的页签会重新显示。 */
  open(itemId?: string): void;
  /** 选中并恢复指定页签，保留当前展开或折叠状态。 */
  activate(itemId: string): void;
  /** 关闭指定页签；最后一个页签关闭时折叠面板。 */
  close(itemId: string): void;
  /** 仅折叠面板，保留当前页签及其内容状态。 */
  collapse(): void;
}
/** 在插件 setup 中创建一次，每个 Agent 的服务作用域分别持有一份。 */
export function createWorkbenchPanelService(
  itemIds: readonly string[] = DEFAULT_WORKBENCH_PANEL_IDS,
): WorkbenchPanelService {
  const first = itemIds[0] ?? '';
  // 页签配置校验：标识不能为空或重复，后续打开和切换只接受这些标识。
  if (itemIds.some(id => !id.trim()) || new Set(itemIds).size !== itemIds.length) {
    throw new Error('WORKBENCH_PANEL_ITEMS_INVALID');
  }
  const allowed = new Set(itemIds);
  let snapshot: WorkbenchPanelSnapshot = { open: false, activeItemId: first, visibleItemIds: [...itemIds] };
  const listeners = new Set<() => void>();
  // 状态更新入口：统一通知面板和快捷按钮，内容组件的挂载由面板负责。
  function update(open: boolean, activeItemId: string, visibleItemIds = snapshot.visibleItemIds) {
    if (activeItemId && !allowed.has(activeItemId)) throw new Error('WORKBENCH_PANEL_ITEM_NOT_FOUND');
    if (snapshot.open === open && snapshot.activeItemId === activeItemId && snapshot.visibleItemIds === visibleItemIds) return;
    snapshot = { open, activeItemId, visibleItemIds };
    for (const listener of listeners) listener();
  }
  function show(open: boolean, id: string) {
    // 重新打开已关闭的页签时，把它放回可见列表末尾。
    if (!allowed.has(id)) throw new Error('WORKBENCH_PANEL_ITEM_NOT_FOUND');
    update(open, id, snapshot.visibleItemIds.includes(id) ? snapshot.visibleItemIds : [...snapshot.visibleItemIds, id]);
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open(id) {
      const target = id ?? snapshot.activeItemId;
      if (id === undefined && !target) return;
      show(true, target);
    },
    activate: id => show(snapshot.open, id),
    close(id) {
      if (!allowed.has(id)) throw new Error('WORKBENCH_PANEL_ITEM_NOT_FOUND');
      const index = snapshot.visibleItemIds.indexOf(id);
      if (index < 0) return;
      const visibleItemIds = snapshot.visibleItemIds.filter(itemId => itemId !== id);
      // 关闭当前页签后优先选中相邻页签；全部关闭后折叠面板。
      const activeItemId = snapshot.activeItemId === id
        ? visibleItemIds[Math.min(index, visibleItemIds.length - 1)] ?? id
        : snapshot.activeItemId;
      update(snapshot.open && visibleItemIds.length > 0, activeItemId, visibleItemIds);
    },
    collapse: () => update(false, snapshot.activeItemId),
  };
}
