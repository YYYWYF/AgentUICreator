// 项目认证服务的接口声明；对接认证时保持用户、状态和方法约定一致。
import type { UIApplicationGateService } from '@za38.03/agent-ui-plugins/contracts';
export const AUTH_SESSION_SERVICE = 'auth.session';
export const AUTH_GATE_SERVICE = 'auth.gate';
export interface YstUser {
  openId: string;
  userName: string;
  sapId?: string;
  employeeId?: string;
  ystId?: string;
  orgId?: string;
  orgName?: string;
  orgPath?: string;
  pathId?: string;
  userType?: string;
  platformUserType?: string;
  avatarUrl?: string;
}
export type LoginIssue = 'signedOut' | 'invalid' | 'callback' | 'configuration' | 'unavailable' | 'forbidden' | 'preview' | 'connected' | 'external' | 'storage';
export interface AuthUser {
  yst?: YstUser;
  displayId?: string | null;
  userId: string;
  userName: string;
  avatar?: string;
}
export interface AuthCredentials {
  account: string;
  password: string;
}
export interface AuthSessionSnapshot {
  status: 'checking' | 'anonymous' | 'authenticated';
  user: AuthUser | null;
  busy: boolean;
  issue?: LoginIssue;
  error: 'sign-in-failed' | 'sign-out-failed' | null;
}
export interface AuthAdapter {
  restore(): Promise<AuthUser | null>;
  signIn(input: AuthCredentials): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** 登录过期或收到 401 时传入 null；资料更新时传入当前用户。 */
  subscribe?(listener: (user: AuthUser | null) => void): () => void;
}
export interface AuthSessionService {
  getSnapshot(): AuthSessionSnapshot;
  subscribe(listener: () => void): () => void;
  signIn(input: AuthCredentials): Promise<void>;
  signOut(): Promise<void>;
  restore(): Promise<void>;
  beginLogin?(): void;
  retry?(): Promise<void>;
  gate: UIApplicationGateService;
  dispose(): void;
}
declare module "@za38.03/agent-ui-runtime/contracts" {
  interface UIPluginServiceMap {
    'auth.session': AuthSessionService;
    'auth.gate': UIApplicationGateService;
  }
}
