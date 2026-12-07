// 仅供显式启用的登录演示；保存展示资料，使用独立 storageKey 隔离宿主实例。
import type { AuthAdapter, AuthUser } from './session';
/**
 * 仅供显式启用的演示使用：只保存展示数据，不保存令牌或密码。
 * 每个宿主实例应使用独立的存储键；不传存储时仅使用隔离的内存。
 * 演示账号可为任意非空值，密码为 "demo"。
 */
export function createDemoAuthAdapter(options: {
  demo: true;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  storageKey?: string;
  failRestore?: boolean;
}): AuthAdapter & { updateUser(user: AuthUser | null): void } {
  if (options.demo !== true) {
    throw new Error('AUTH_DEMO_REQUIRES_EXPLICIT_OPT_IN');
  }
  if (options.storage && !options.storageKey) {
    throw new Error('AUTH_DEMO_STORAGE_KEY_REQUIRED');
  }
  const key = options.storageKey ?? '';
  let user: AuthUser | null = null;
  const listeners = new Set<(user: AuthUser | null) => void>();
  const updateUser = (value: AuthUser | null) => {
    user = value
      ? {
          userId: value.userId,
          userName: value.userName,
          ...(typeof value.avatar === 'string' ? { avatar: value.avatar } : {}),
        }
      : null;
    if (options.storage) {
      if (user) {
        options.storage.setItem(key, JSON.stringify(user));
      } else {
        options.storage.removeItem(key);
      }
    }
    listeners.forEach((listener) => listener(user));
  };
  return {
    async restore() {
      if (options.failRestore) {
        throw new Error('AUTH_DEMO_RESTORE_FAILED');
      }
      const stored = options.storage?.getItem(key);
      if (stored) {
        const value = JSON.parse(stored);
        if (typeof value.userId !== 'string' || typeof value.userName !== 'string') {
          throw new Error('AUTH_DEMO_INVALID_PROFILE');
        }
        user = {
          userId: value.userId,
          userName: value.userName,
          ...(typeof value.avatar === 'string' ? { avatar: value.avatar } : {}),
        };
      }
      return user;
    },
    async signIn(input) {
      if (!input.account.trim() || input.password !== 'demo') {
        throw new Error('AUTH_DEMO_SIGN_IN_FAILED');
      }
      const value = { userId: input.account.trim(), userName: input.account.trim() };
      updateUser(value);
      return value;
    },
    async signOut() {
      updateUser(null);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateUser,
  };
}
