import { YstLoginPlugin as Implementation } from '@za38.03/agent-ui-plugins/yst-login';
import type { ComponentProps } from 'react';
import { useAuthSession } from '../../services/hooks/useAuthSession';

export function YstLoginPlugin(props: ComponentProps<typeof Implementation>) {
  const { beginLogin, retry } = useAuthSession();
  const state = useAuthSession((value) => value);
  return (
    <Implementation
      issue={state.issue}
      pending={state.status === 'checking' || state.busy}
      failedLogout={state.error === 'sign-out-failed'}
      onLogin={beginLogin}
      onRetry={retry}
      {...props}
    />
  );
}
