import type { ComponentProps, ReactNode } from 'react';
import { Button, useLocale } from '../../../../public.js';

export interface YstLoginPluginProps extends Omit<ComponentProps<'div'>, 'children'> {
  renderSlot?: (name: string, fallback?: ReactNode) => ReactNode;
  renderScopedSlot?: (name: string, scope: { kind: string; value: unknown }, fallback?: ReactNode) => ReactNode;
  issue?:
    | 'signedOut'
    | 'invalid'
    | 'callback'
    | 'configuration'
    | 'unavailable'
    | 'forbidden'
    | 'preview'
    | 'connected'
    | 'external'
    | 'storage'
    | undefined;
  pending?: boolean;
  failedLogout?: boolean;
  onLogin?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
}

/** The identity provider owns the sign-in form. */
export function CanonicalYstLoginPlugin({
  renderSlot: _slot,
  renderScopedSlot: _scoped,
  pending,
  failedLogout,
  issue,
  onLogin,
  onRetry,
  className,
  ...props
}: YstLoginPluginProps) {
  const messages = useLocale('auth');
  const login = !failedLogout && (issue === 'signedOut' || issue === 'invalid' || issue === 'callback');
  return (
    <div {...props} className={['yst-login-plugin', className].filter(Boolean).join(' ')} data-ui-plugin='yst-login'>
      <div className='yst-login-card'>
        <p role={pending || login ? 'status' : 'alert'}>
          {pending
            ? messages.checking
            : failedLogout
              ? messages.signOutFailed
              : issue
                ? messages[issue]
                : messages.notSignedIn}
        </p>
        {!pending && issue !== 'connected' && (
          <div className='yst-login-actions'>
            <Button type='button' onClick={login ? onLogin : onRetry}>
              {login ? messages.ystSignIn : messages.retryYst}
            </Button>
            {failedLogout && onLogin && (
              <Button type='button' variant='outline' onClick={onLogin}>
                {messages.ystSignIn}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
