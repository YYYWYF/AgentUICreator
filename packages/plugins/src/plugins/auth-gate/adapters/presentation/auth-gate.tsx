// 根据认证状态展示登录表单或检查状态，实际认证交给注入的会话服务。
import { type ComponentProps, type ReactNode, useState } from 'react';

import { Button, Input, useLocale } from '../../../../public.js';
import type { AuthSessionSnapshot } from './auth-contract.js';
// 登录门禁可配置项：可自定义标题、表单属性、账号/密码输入框及提交按钮属性。
export interface AuthGatePluginProps extends Omit<ComponentProps<'div'>, 'children' | 'title'> {
  title?: ReactNode;
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  session?: { signIn(input: { account: string; password: string }): Promise<void> } | undefined;
  state?: AuthSessionSnapshot;
  formProps?: Omit<ComponentProps<'form'>, 'children'>;
  accountInputProps?: Omit<ComponentProps<typeof Input>, 'children' | 'value' | 'defaultValue'>;
  passwordInputProps?: Omit<ComponentProps<typeof Input>, 'children' | 'value' | 'defaultValue'>;
  submitButtonProps?: Omit<ComponentProps<typeof Button>, 'children'>;
}
// 登录界面主组件：恢复会话阶段显示检查提示，未登录时展示账号密码表单。
export function CanonicalAuthGatePlugin({
  renderSlot: _renderSlot,
  renderScopedSlot: _renderScopedSlot,
  title,
  session,
  state = { status: 'checking', user: null, busy: false, error: null },
  formProps,
  accountInputProps,
  passwordInputProps,
  submitButtonProps,
  ...rootProps
}: AuthGatePluginProps) {
  const messages = useLocale('auth');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  if (state.status === 'checking') {
    return (
      <div {...rootProps} className={['auth-gate-plugin', rootProps.className].filter(Boolean).join(' ')} role='status'>
        {messages.checking}
      </div>
    );
  }
  return (
    <div {...rootProps} className={['auth-gate-plugin', rootProps.className].filter(Boolean).join(' ')}>
      <form
        className='auth-gate-form'
        {...formProps}
        onSubmit={(event) => {
          formProps?.onSubmit?.(event);
          if (event.defaultPrevented) {
            return;
          }
          event.preventDefault();
          const credentials = { account, password };
          setPassword('');
          void session?.signIn(credentials);
        }}
        aria-busy={state.busy}
      >
        <h1>{title ?? messages.title}</h1>
        <label>
          {messages.account}
          <Input
            name='username'
            autoComplete='username'
            required
            value={account}
            disabled={state.busy}
            {...accountInputProps}
            onChange={(event) => {
              accountInputProps?.onChange?.(event);
              setAccount(event.target.value);
            }}
          />
        </label>
        <label>
          {messages.password}
          <Input
            name='password'
            type='password'
            autoComplete='current-password'
            required
            value={password}
            disabled={state.busy}
            {...passwordInputProps}
            onChange={(event) => {
              passwordInputProps?.onChange?.(event);
              setPassword(event.target.value);
            }}
          />
        </label>
        {state.error && (
          <p role='alert'>{state.error === 'sign-in-failed' ? messages.signInFailed : messages.signOutFailed}</p>
        )}
        <Button type='submit' disabled={state.busy || !session} {...submitButtonProps}>
          {state.busy ? messages.working : messages.signIn}
        </Button>
      </form>
    </div>
  );
}
