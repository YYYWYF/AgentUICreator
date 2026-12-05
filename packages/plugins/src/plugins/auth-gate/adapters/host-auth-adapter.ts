// 接入宿主认证的修改入口：替换 restore、signIn 和 signOut，凭据由认证客户端管理。
import type { AuthAdapter } from '@za38.03/agent-ui-plugins/auth-gate';
/** Host-owned seam. Replace this factory with the application's existing auth
 * client. Keep credentials, cookies and tokens in that client, outside UI state.
 * Throw during restore for unrecoverable initialization; return null for expiry.
 * Protected APIs must independently authorize every request on the backend.
 * Never enable the demo adapter automatically, including in development.
 */
export function createHostAuthAdapter(): AuthAdapter {
  return {
    restore: async () => {
      throw new Error('AUTH_ADAPTER_NOT_CONFIGURED');
    },
    signIn: async () => {
      throw new Error('AUTH_ADAPTER_NOT_CONFIGURED');
    },
    signOut: async () => {},
  };
}
