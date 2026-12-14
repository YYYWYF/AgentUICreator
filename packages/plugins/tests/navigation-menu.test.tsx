// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AgentUILocaleProvider, NavigationMenu } from '../src/public';
import { StackNavigationRuntime } from '../../runtime/src/ui/runtime/layout/StackNavigationRuntime';

it.each(['en-US', 'zh-CN'] as const)('controls a Runtime Stack using shared %s copy', async locale => {
  const service = new StackNavigationRuntime();
  service.reconcile({ type: 'stack', id: 'main', viewIds: ['chat', 'files'],
    children: [{ type: 'slot', id: 'chat', slotId: 'chat' }, { type: 'slot', id: 'files', slotId: 'files' }] });
  const host = document.createElement('div'), root = createRoot(host);
  try {
    await act(async () => root.render(<AgentUILocaleProvider locale={locale}><NavigationMenu service={service} items={[{id:'chat',type:'view',viewId:'chat',label:locale === 'zh-CN' ? '聊天' : 'Chat'}]} /></AgentUILocaleProvider>));
    const button = host.querySelector<HTMLButtonElement>('[data-menu-item-id="chat"]')!;
    expect(button.textContent).toBe(locale === 'zh-CN' ? '聊天' : 'Chat');
    expect(button.getAttribute('aria-current')).toBe('page');
    await act(async () => service.selectView('main', 'files'));
    expect(button.getAttribute('aria-current')).toBeNull();
    await act(async () => button.click());
    expect(service.getSnapshot().stacks.main?.activeViewId).toBe('chat');
    await act(async () => root.render(<AgentUILocaleProvider locale={locale}><NavigationMenu service={service} stackId='constructor' items={[{id:'chat',type:'view',viewId:'chat',label:locale === 'zh-CN' ? '聊天' : 'Chat'}]} /></AgentUILocaleProvider>));
    expect(host.querySelector('[data-menu-item-id="chat"]')!.matches(':disabled, [aria-disabled="true"]')).toBe(true);
  } finally { await act(async () => root.unmount()); }
});

it.each(['en-US', 'zh-CN'] as const)('provides an extensible default new-conversation action in %s without a Stack', async locale => {
  const host = document.createElement('div'), root = createRoot(host);
  const create = vi.fn(async () => {}), custom = vi.fn();
  try {
    await act(async () => root.render(<AgentUILocaleProvider locale={locale}><NavigationMenu presentation='toolbar'
      onNewConversation={create} items={defaults => [...defaults, { id: 'custom', type: 'action', label: 'Custom', onSelect: custom }]} /></AgentUILocaleProvider>));
    const button = host.querySelector<HTMLButtonElement>('[data-menu-item-id="new-chat"]')!;
    expect(button.getAttribute('aria-label')).toBe(locale === 'zh-CN' ? '新建会话' : 'New conversation');
    expect(button.querySelector('.navigation-menu-label')).toBeNull();
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.getAttribute('aria-current')).toBeNull();
    await act(async () => button.click()); expect(create).toHaveBeenCalledOnce();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-menu-item-id="custom"]')!.click()); expect(custom).toHaveBeenCalledOnce();
    await act(async () => root.render(<AgentUILocaleProvider locale={locale}><NavigationMenu items={[]} /></AgentUILocaleProvider>));
    expect(host.querySelector('[data-menu-item-id]')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('guards pending actions and presents localized action failures without changing selected views', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  let rejectAction: ((reason: Error) => void) | undefined;
  const action = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectAction = reject; }));
  try {
    await act(async () => root.render(<AgentUILocaleProvider locale='zh-CN'><NavigationMenu onNewConversation={action} /></AgentUILocaleProvider>));
    const button = host.querySelector<HTMLButtonElement>('[data-menu-item-id="new-chat"]')!;
    await act(async () => { button.click(); button.click(); });
    expect(action).toHaveBeenCalledOnce();
    await act(async () => rejectAction?.(new Error('failed')));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('操作失败，请重试。');
    expect(button.getAttribute('aria-disabled')).toBeNull();
  } finally { await act(async () => root.unmount()); }
});

it('shows sidebar menu tooltips only while the panel is compact', async () => {
  const panel = document.createElement('div');
  panel.className = 'app-ui-layout-collapsible-panel';
  panel.dataset.layoutPanelState = 'expanded';
  document.body.append(panel);
  const root = createRoot(panel);
  const tooltip = () => document.querySelector('[data-slot="tooltip-content"]');
  try {
    await act(async () => root.render(<AgentUILocaleProvider locale='zh-CN'>
      <NavigationMenu onNewConversation={() => {}} />
    </AgentUILocaleProvider>));
    const button = panel.querySelector<HTMLButtonElement>('[data-menu-item-id="new-chat"]')!;
    await act(async () => button.focus());
    expect(tooltip()).toBeNull();
    await act(async () => { button.blur(); panel.dataset.layoutPanelState = 'compact'; });
    await act(async () => button.focus());
    expect(tooltip()?.textContent).toBe('新建会话');
    await act(async () => { panel.dataset.layoutPanelState = 'expanded'; });
    expect(tooltip()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    panel.remove();
  }
});
