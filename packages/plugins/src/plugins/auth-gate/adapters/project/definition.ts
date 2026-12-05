// 插件注册入口：将登录入口的清单、组件和服务依赖交给 Runtime。
import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { AGENT_UI_LOCALE_SERVICE } from '@za38.03/agent-ui-runtime/ui/services/agent-ui-locale';
import { createHostAuthAdapter } from '../../services/auth/adapter';
import { AUTH_GATE_SERVICE, AUTH_SESSION_SERVICE } from '../../services/auth/session';
import { LoginScreen } from './index';
import manifestJson from './manifest.json';
import { createAuthSession } from './session';
export const authGatePlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifestJson),
  provides: [AUTH_GATE_SERVICE, AUTH_SESSION_SERVICE],
  optionalInject: [AGENT_UI_LOCALE_SERVICE],
  setup({ services }) {
    const session = createAuthSession(createHostAuthAdapter());
    services.provide(AUTH_GATE_SERVICE, session.gate);
    services.provide(AUTH_SESSION_SERVICE, session);
    void session.restore();
    return () => session.dispose();
  },
  Component: LoginScreen,
};
export default authGatePlugin;
