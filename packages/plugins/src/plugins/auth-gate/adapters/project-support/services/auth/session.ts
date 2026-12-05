// 项目认证服务的接口声明；对接认证时保持用户、状态和方法约定一致。
import type { UIApplicationGateService } from '@za38.03/agent-ui-plugins/contracts';
export const AUTH_SESSION_SERVICE = 'auth.session';
export const AUTH_GATE_SERVICE = 'auth.gate';
export interface AuthUser {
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
  error: 'sign-in-failed' | 'sign-out-failed' | null;
}
export interface AuthAdapter {
  restore(): Promise<AuthUser | null>;
  signIn(input: AuthCredentials): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** Notify expiry/401 with null; profile updates with the current user. */
  subscribe?(listener: (user: AuthUser | null) => void): () => void;
}
export interface AuthSessionService {
  getSnapshot(): AuthSessionSnapshot;
  subscribe(listener: () => void): () => void;
  signIn(input: AuthCredentials): Promise<void>;
  signOut(): Promise<void>;
  restore(): Promise<void>;
  gate: UIApplicationGateService;
  dispose(): void;
}
declare module "@za38.03/agent-ui-runtime/contracts" {
  interface UIPluginServiceMap {
    'auth.session': AuthSessionService;
    'auth.gate': UIApplicationGateService;
  }
}
