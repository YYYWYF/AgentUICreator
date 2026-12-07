// 展示工作台内容与操作区，并连接面板服务的开关和更新。
import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FileTextIcon, PanelRightIcon, XIcon } from 'lucide-react';
import { useLocale, usePluginService } from '../../../../public.js';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-plugins/contracts';
import type { WorkbenchPanelService, WorkbenchPanelSnapshot } from './service.js';

// 单个工作台页签配置：包含唯一 id、标题、可选图标和要展示的业务组件 content。
export interface WorkbenchPanelItem {
  id: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
}
// 工作台侧栏可配置项：可配置页签列表、右侧面板宽度（默认 360px，最大 45% 容器宽），或完全受控开关状态。
export interface WorkbenchPanelProps extends Partial<UIPluginComponentProps> {
  service?: WorkbenchPanelService | undefined;
  /** 面板中可展示的全部页签；配合 service 使用时，id 需与初始化服务时一致。 */
  items?: readonly WorkbenchPanelItem[] | undefined;
  /** 左侧主内容区渲染回调（通常放会话界面）。 */
  renderMain?: () => ReactNode;
  /** 左侧主区域顶部的操作按钮。 */
  mainActions?: ReactNode;
  /** 受控展开状态；不传时自动读取工作台面板服务。 */
  open?: boolean | undefined;
  /** 受控当前选中页签的 id。 */
  activeItemId?: string | undefined;
  /** 受控可见页签 id 列表（数组顺序即页签展示顺序）。 */
  visibleItemIds?: readonly string[] | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  onActiveItemChange?: ((id: string) => void) | undefined;
  onVisibleItemsChange?: ((ids: readonly string[]) => void) | undefined;
  /** 右侧面板目标宽度（单位 px），实际不会超过容器宽度的 45%。 */
  panelWidth?: number | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
}
const CLOSED: WorkbenchPanelSnapshot = { open: false, activeItemId: '', visibleItemIds: [] };
// 工作台面板整体布局：左侧主会话区 + 右上角展开/收起按钮 + 右侧多页签业务面板。
export function WorkbenchPanel({
  service,
  items: suppliedItems,
  renderSlot,
  renderMain,
  mainActions,
  open: controlledOpen,
  activeItemId: controlledActive,
  visibleItemIds: controlledVisible,
  onOpenChange,
  onActiveItemChange,
  onVisibleItemsChange,
  panelWidth = 360,
  className,
  style,
}: WorkbenchPanelProps) {
  const messages = useLocale('workbenchPanel');
  // 状态来源：优先使用受控属性，未提供的状态再读取面板服务。
  const snapshot = usePluginService(service, snapshot => snapshot, CLOSED);
  const open = controlledOpen ?? snapshot.open;
  const activeId = controlledActive ?? snapshot.activeItemId;
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const [closedItemIds, setClosedItemIds] = useState<readonly string[]>([]);
  const items = suppliedItems ?? [];
  const visibleItemIds =
    controlledVisible ??
    (service
      ? snapshot.visibleItemIds
      : items.filter((item) => !closedItemIds.includes(item.id)).map((item) => item.id));
  const visibleItems = visibleItemIds.flatMap((itemId) => {
    const item = items.find((candidate) => candidate.id === itemId);
    return item ? [item] : [];
  });
  const active = visibleItems.find((item) => item.id === activeId) ?? visibleItems[0];
  const expanded = open && !!active;
  const mainContent = renderMain?.();
  // 恢复面板：优先打开原有页签；已关闭的页签也可重新加入。
  function restore() {
    const itemId = active?.id ?? items.find((item) => item.id === activeId)?.id ?? items[0]?.id;
    if (!itemId) return;
    service?.open(itemId);
    if (!visibleItemIds.includes(itemId)) {
      if (!service) setClosedItemIds((previous) => previous.filter((id) => id !== itemId));
      onVisibleItemsChange?.([...visibleItemIds, itemId]);
    }
    onActiveItemChange?.(itemId);
    onOpenChange?.(true);
  }
  function select(itemId: string) {
    // 点击页签时同时展开面板，并向受控模式报告当前选择。
    service?.open(itemId);
    onActiveItemChange?.(itemId);
    onOpenChange?.(true);
  }
  function collapse() {
    service?.collapse();
    onOpenChange?.(false);
  }
  function close(itemId: string) {
    // 关闭页签后把焦点交给相邻页签；没有剩余页签时回到展开按钮。
    const index = visibleItems.findIndex((item) => item.id === itemId);
    const remaining = visibleItems.filter((item) => item.id !== itemId);
    const next = active?.id === itemId ? remaining[Math.min(index, remaining.length - 1)] : active;
    service?.close(itemId);
    if (!service) setClosedItemIds((previous) => [...previous, itemId]);
    onVisibleItemsChange?.(remaining.map((item) => item.id));
    if (next) {
      if (next.id !== active?.id) onActiveItemChange?.(next.id);
      tabRefs.current.get(next.id)?.focus({ preventScroll: true });
    } else {
      onOpenChange?.(false);
      toggleRef.current?.focus({ preventScroll: true });
    }
  }
  return (
    <section
      data-ui-plugin='workbench-panel'
      data-open={expanded}
      className={['workbench-panel', className].filter(Boolean).join(' ')}
      style={{
        ...style,
        gridTemplateColumns: expanded ? `minmax(0, 1fr) min(${Math.max(0, panelWidth)}px, 45%)` : 'minmax(0, 1fr) 48px',
      }}
    >
      {/* 1. 左侧主区域（通常是会话区） */}
      <div className='workbench-panel-main'>
        <div className='workbench-panel-main-actions'>{renderSlot?.('mainActions', mainActions) ?? mainActions}</div>
        <div className='workbench-panel-conversation'>
          {renderSlot?.('main', mainContent, { sizing: 'fill' }) ?? mainContent}
        </div>
      </div>
      {/* 2. 右上角展开 / 收起工作台按钮 */}
      <button
        ref={toggleRef}
        type='button'
        className={`workbench-panel-toggle ${expanded ? 'workbench-panel-collapse' : 'workbench-panel-restore'}`}
        onClick={expanded ? collapse : restore}
        disabled={items.length === 0}
        aria-label={expanded ? messages.collapse : messages.open}
        title={expanded ? messages.collapse : messages.open}
        aria-expanded={expanded}
        aria-controls={`${id}-side`}
      >
        <PanelRightIcon aria-hidden='true' />
      </button>
      {/* 3. 右侧多页签工作台（收起时仅保留窄边栏 rail） */}
      <div className='workbench-panel-rail' hidden={expanded} />
      <aside id={`${id}-side`} className='workbench-panel-side' hidden={!expanded} aria-label={messages.region}>
        <header className='workbench-panel-header'>
          <div role='tablist' aria-label={messages.tabs} className='workbench-panel-tabs'>
            {visibleItems.map((item, index) => (
              <div
                key={item.id}
                role='presentation'
                className='workbench-panel-tab'
                data-active={active?.id === item.id}
              >
                <button
                  type='button'
                  role='tab'
                  className='workbench-panel-tab-trigger'
                  id={`${id}-tab-${item.id}`}
                  aria-controls={`${id}-content-${item.id}`}
                  aria-selected={active?.id === item.id}
                  tabIndex={active?.id === item.id ? 0 : -1}
                  ref={(element) => {
                    if (element) tabRefs.current.set(item.id, element);
                    else tabRefs.current.delete(item.id);
                  }}
                  onClick={() => select(item.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Delete') {
                      event.preventDefault();
                      close(item.id);
                      return;
                    }
                    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                    const nextIndex =
                      event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? visibleItems.length - 1
                          : offset
                            ? (index + offset + visibleItems.length) % visibleItems.length
                            : -1;
                    const next = visibleItems[nextIndex];
                    if (!next) return;
                    event.preventDefault();
                    select(next.id);
                    tabRefs.current.get(next.id)?.focus();
                  }}
                >
                  <span className='workbench-panel-tab-icon' aria-hidden='true'>
                    {item.icon ?? <FileTextIcon />}
                  </span>
                  <span className='workbench-panel-tab-label'>{item.label}</span>
                </button>
                <button
                  type='button'
                  className='workbench-panel-tab-close'
                  aria-label={messages.closeItem.replace('{name}', item.label)}
                  title={messages.closeItem.replace('{name}', item.label)}
                  tabIndex={active?.id === item.id ? 0 : -1}
                  onClick={() => close(item.id)}
                >
                  <XIcon aria-hidden='true' />
                </button>
              </div>
            ))}
          </div>
        </header>
        {/* 4. 页签内容区：所有页签保持挂载、仅用 hidden 隐藏未选中项，切换页签不丢表单状态 */}
        {items.map((item) => (
          <div
            key={item.id}
            role='tabpanel'
            className='workbench-panel-content'
            id={`${id}-content-${item.id}`}
            aria-labelledby={`${id}-tab-${item.id}`}
            hidden={!expanded || active?.id !== item.id}
          >
            {item.content}
          </div>
        ))}
      </aside>
    </section>
  );
}
