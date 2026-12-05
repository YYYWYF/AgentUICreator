// 约定登录用户、凭据与认证适配器的接口，供宿主接入自己的认证系统。
export interface UIApplicationGateSnapshot {
  status: 'checking' | 'ready' | 'blocked' | 'error';
  message?: string;
}
export interface UIApplicationGateService {
  getSnapshot(): UIApplicationGateSnapshot;
  subscribe(listener: () => void): () => void;
}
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
