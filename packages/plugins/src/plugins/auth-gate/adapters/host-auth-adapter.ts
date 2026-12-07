// 接入宿主认证的修改入口：替换 restore、signIn 和 signOut，凭据由认证客户端管理。
import type { AuthAdapter } from '@za38.03/agent-ui-plugins/auth-gate';
/**
 * 宿主认证适配器：将 restore / signIn / signOut 接入项目现有的认证客户端。
 * 约束说明：
 * - Token、Cookie、密码等凭据仅保存在认证客户端中，不进入 UI state；
 * - restore 遇到无法恢复的初始化错误应抛出异常；未登录或会话过期返回 null；
 * - 受保护接口须在后端对每次请求独立鉴权；演示适配器仅显式启用。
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
