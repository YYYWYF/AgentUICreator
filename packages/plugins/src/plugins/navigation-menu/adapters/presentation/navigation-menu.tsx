// 导航菜单的展示适配：连接会话能力与界面组件；外观和组合优先通过 props 调整。
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { CirclePlusIcon, LayoutGridIcon } from 'lucide-react';
import type { UIPluginComponentProps } from '@za38.03/agent-ui-runtime/contracts';
import {
  useLocale, usePluginService, ConversationTooltipIconButton,
  Button, AgentUITooltipProvider as TooltipProvider, AgentUITooltip as Tooltip,
  AgentUITooltipTrigger as TooltipTrigger, AgentUITooltipContent as TooltipContent,
  type StackNavigationService, type StackNavigationSnapshot,
} from '../../../../public.js';

interface NavigationMenuItemBase {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
}
export type NavigationMenuItem = NavigationMenuItemBase & (
  | { readonly type: 'view'; readonly viewId: string }
  | { readonly type: 'action'; readonly onSelect: () => void | Promise<void> }
);
// 导航菜单可配置项：可自定义菜单项列表（或用函数在默认“新建会话”基础上增删）、新建会话回调，以及展示形态。
export interface NavigationMenuProps extends Omit<ComponentProps<'nav'>, 'children' | 'content'>, Partial<UIPluginComponentProps> {
  service?: StackNavigationService | undefined;
  stackId?: string | undefined;
  /** 菜单项列表；支持传入数组直接替换，或传函数 (defaults) => [...] 在默认项基础上增删重排。 */
  items?: readonly NavigationMenuItem[] | ((defaults: readonly NavigationMenuItem[]) => readonly NavigationMenuItem[]) | undefined;
  /** 点击默认“新建会话”按钮时触发的回调。 */
  onNewConversation?: (() => void | Promise<void>) | undefined;
  /** 展示形态：sidebar（侧栏图标+文字菜单）或 toolbar（紧凑纯图标工具栏）。 */
  presentation?: 'sidebar' | 'toolbar' | undefined;
}
const EMPTY: StackNavigationSnapshot = { stacks: {} };
// 导航菜单主组件：type="view" 的项切换视图，type="action" 的项执行异步回调并自动处理禁用与错误提示。
export function NavigationMenu({
  service, stackId = 'main', items, onNewConversation, presentation = 'sidebar',
  className, renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot, ...props
}: NavigationMenuProps) {
  const messages = useLocale('navigationMenu');
  const snapshot = usePluginService(service, state => state, EMPTY);
  const state = Object.hasOwn(snapshot.stacks, stackId) ? snapshot.stacks[stackId] : undefined;
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const runningAction = useRef(false);
  const defaults: readonly NavigationMenuItem[] = [{
    id: 'new-chat', type: 'action', label: messages.newConversation, icon: <CirclePlusIcon />,
    disabled: !onNewConversation, onSelect: onNewConversation ?? (() => undefined),
  }];
  const choices = typeof items === 'function' ? items(defaults) : items ?? defaults;
  const unavailable = (item: NavigationMenuItem): boolean => !!item.disabled ||
    (item.type === 'view' ? !service || !state?.viewIds.includes(item.viewId) : pending !== null);
  const active = (item: NavigationMenuItem): boolean => item.type === 'view' && state?.activeViewId === item.viewId;
  const select = async (item: NavigationMenuItem): Promise<void> => {
    if (unavailable(item)) return;
    if (item.type === 'view') { service?.selectView(stackId, item.viewId); return; }
    if (runningAction.current) return;
    runningAction.current = true;
    setPending(item.id); setFailed(false);
    try { await item.onSelect(); }
    catch { setFailed(true); }
    finally { runningAction.current = false; setPending(null); }
  };
  const entries = <MenuEntries items={choices} toolbar={presentation === 'toolbar'} active={active}
    unavailable={unavailable} select={select} />;
  return <nav aria-label={messages.label} {...props} data-ui-plugin='navigation-menu'
    data-presentation={presentation} className={['navigation-menu', className].filter(Boolean).join(' ')}>
    {entries}
    {failed && <span className='navigation-menu-error' role='alert'>{messages.actionFailed}</span>}
  </nav>;
}
// 菜单项按钮渲染：toolbar 形态只渲染带悬浮提示的图标按钮，sidebar 形态渲染图标+文字行。
function MenuEntries({ items, toolbar, active, unavailable, select }: {
  items: readonly NavigationMenuItem[];
  toolbar: boolean;
  active: (item: NavigationMenuItem) => boolean;
  unavailable: (item: NavigationMenuItem) => boolean;
  select: (item: NavigationMenuItem) => Promise<void>;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const panel = menuRef.current?.closest('.app-ui-layout-collapsible-panel');
    if (!panel) return;
    const sync = () => setCompact(panel.getAttribute('data-layout-panel-state') === 'compact');
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(panel, { attributeFilter: ['data-layout-panel-state'] });
    return () => observer.disconnect();
  }, [toolbar]);

  if (toolbar) return <>{items.map(item => <ConversationTooltipIconButton key={item.id} type='button'
    tooltip={item.label} aria-label={item.label} aria-current={active(item) ? 'page' : undefined}
    disabled={unavailable(item)} data-menu-item-id={item.id} data-menu-item-type={item.type}
    className='navigation-menu-toolbar-button' onClick={() => void select(item)}>
    <span className='navigation-menu-icon' aria-hidden='true'>{item.icon ?? <LayoutGridIcon />}</span>
  </ConversationTooltipIconButton>)}</>;
  return <TooltipProvider><div ref={menuRef} className='navigation-menu-items'>{items.map(item => <Tooltip key={item.id} disabled={!compact}>
    <TooltipTrigger render={<Button type='button' variant='ghost' className='navigation-menu-item'
      aria-label={item.label} aria-current={active(item) ? 'page' : undefined}
      disabled={unavailable(item)} aria-disabled={unavailable(item) || undefined}
      data-menu-item-id={item.id} data-menu-item-type={item.type} onClick={() => void select(item)} />}>
      <span className='navigation-menu-icon' aria-hidden='true'>{item.icon ?? <LayoutGridIcon />}</span>
      <span className='navigation-menu-label'>{item.label}</span>
    </TooltipTrigger>
    <TooltipContent side='right'>{item.label}</TooltipContent>
  </Tooltip>)}</div></TooltipProvider>;
}
