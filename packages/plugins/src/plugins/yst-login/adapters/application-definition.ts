import type { UIPluginDefinition } from '@za38.03/agent-ui-plugins';
import implementation from '@za38.03/agent-ui-plugins/yst-login';
import { AUTH_GATE_SERVICE, AUTH_SESSION_SERVICE } from '../../services/auth/session';
import { acquireYstSession } from '../../services/auth/yst-client';
import { YstLoginPlugin } from './index';

export const ystLoginPlugin: UIPluginDefinition = {
  manifest: implementation.manifest,
  provides: [AUTH_GATE_SERVICE, AUTH_SESSION_SERVICE],
  setup: implementation.bindSetup(
    ({ services, application }: Parameters<NonNullable<UIPluginDefinition['setup']>>[0]) => {
      const session = acquireYstSession(application?.agentId);
      services.provide(AUTH_GATE_SERVICE, session.gate);
      services.provide(AUTH_SESSION_SERVICE, session);
      void session.restore();
      return () => session.dispose();
    },
  ),
  Component: YstLoginPlugin,
};
export default ystLoginPlugin;
