// 展示当前账号与退出入口，用户资料从认证会话服务读取。
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef, useState } from 'react';

import {
  ChevronsUpDownIcon as ChevronsUpDown,
  LogOutIcon as LogOut,
  UserRoundIcon as UserRound,
} from '../../../../plugin-support.js';
import {
  AgentUIPopover,
  AgentUIPopoverContent,
  AgentUIPopoverTrigger,
  Button,
  useLocale,
} from '../../../../public.js';
export interface AuthAccountUser {
  userId?: string | undefined;
  displayId?: string | null;
  userName?: string | undefined;
  avatar?: string | undefined;
}
// 账号区可配置项：支持传入宿主用户信息、会话退出方法及按钮/弹层属性。
export interface AuthAccountPluginProps extends Omit<ComponentProps<'div'>, 'children'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  hostUser?: AuthAccountUser | null | undefined;
  session?: { signOut(): Promise<void> } | undefined;
  snapshot?: { user: AuthAccountUser | null; busy: boolean };
  buttonProps?: Omit<ComponentProps<typeof AgentUIPopoverTrigger>, 'children'>;
  menuProps?: Omit<ComponentProps<typeof AgentUIPopoverContent>, 'children'>;
  signOutButtonProps?: Omit<ComponentProps<typeof Button>, 'children'>;
}
// 账号入口组件：由宿主托管登录或未登录时仅展示头像和名称；使用内置登录时点击弹出含“退出登录”的菜单。
export function CanonicalAuthAccountPlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  hostUser,
  session,
  snapshot = { user: null, busy: false },
  buttonProps,
  menuProps,
  signOutButtonProps,
  ...rootProps
}: AuthAccountPluginProps) {
  const messages = useLocale('auth');
  const user = hostUser === undefined ? snapshot.user : hostUser;
  const busy = snapshot.busy;
  const [menu, setMenu] = useState(false);
  const userName = user?.userName?.trim() || messages.notSignedIn;
  const userId = user?.displayId === undefined ? user?.userId?.trim() : user.displayId?.trim();
  const avatarUrl = user?.avatar?.trim();
  const avatar = (
    <span className='auth-account-avatar' aria-hidden='true'>
      {avatarUrl ? <img src={avatarUrl} alt='' /> : <UserRound size={18} />}
    </span>
  );
  // Older Chromium cannot apply the 64px container query. Observe the
  // account slot itself, which can be narrow even in a wide window.
  const triggerDetails = useRef<HTMLSpanElement>(null);
  const interactive = hostUser === undefined && !!user;
  useLayoutEffect(() => {
    const account = triggerDetails.current?.closest('.auth-account-plugin');
    const view = account?.ownerDocument.defaultView;
    if (!account || !view?.ResizeObserver || view.CSS?.supports('container-type: inline-size')) return;
    const observer = new view.ResizeObserver(([entry]) => {
      if (entry) account.toggleAttribute('data-account-compact', entry.contentRect.width <= 64);
    });
    observer.observe(account);
    return () => observer.disconnect();
  }, [interactive]);
  const identity = (trigger: boolean) => (
    <span ref={trigger ? triggerDetails : undefined} className='auth-account-details'>
      <strong>{userName}</strong>
      {userId && <span>{userId}</span>}
    </span>
  );
  if (!interactive) {
    return (
      <div
        {...rootProps}
        className={['auth-account-plugin', rootProps.className].filter(Boolean).join(' ')}
        data-ui-plugin='auth-account'
      >
        <div className='auth-account-trigger' title={userName}>
          {avatar}
          {identity(true)}
        </div>
      </div>
    );
  }
  return (
    <div
      {...rootProps}
      className={['auth-account-plugin', rootProps.className].filter(Boolean).join(' ')}
      data-ui-plugin='auth-account'
    >
      <AgentUIPopover open={menu} onOpenChange={setMenu}>
        <AgentUIPopoverTrigger
          className='auth-account-trigger'
          aria-label={messages.accountMenu}
          title={userName}
          {...buttonProps}
        >
          {avatar}
          {identity(true)}
          <ChevronsUpDown className='auth-account-chevron' aria-hidden='true' />
        </AgentUIPopoverTrigger>
        <AgentUIPopoverContent
          side='top'
          align='end'
          sideOffset={10}
          className='auth-account-popover'
          aria-label={messages.accountMenu}
          {...menuProps}
        >
          <div className='auth-account-menu-heading'>{messages.account}</div>
          <div className='auth-account-profile'>
            {avatar}
            {identity(false)}
          </div>
          {/* 账号菜单操作区 */}
          <div className='auth-account-menu-actions'>
            <Button
              className='auth-account-sign-out'
              variant='ghost'
              disabled={busy}
              {...signOutButtonProps}
              onClick={(event) => {
                signOutButtonProps?.onClick?.(event);
                if (!event.defaultPrevented) {
                  setMenu(false);
                  void session?.signOut();
                }
              }}
            >
              {
                <>
                  <LogOut aria-hidden='true' />
                  <span>{messages.signOut}</span>
                </>
              }
            </Button>
          </div>
        </AgentUIPopoverContent>
      </AgentUIPopover>
    </div>
  );
}
