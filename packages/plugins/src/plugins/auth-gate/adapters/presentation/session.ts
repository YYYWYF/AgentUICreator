// 维护登录检查、登录和退出状态，并通知应用入口是否可进入。
import type {
  AuthAdapter,
  AuthSessionService,
  AuthSessionSnapshot,
  AuthUser,
  UIApplicationGateSnapshot,
} from './auth-contract.js';

/** 认证会话状态管理：统一处理登录态恢复、登录、退出登录与账号切换通知（状态未变时复用快照）。 */
export function createAuthSession(adapter: AuthAdapter): AuthSessionService {
  let snapshot: AuthSessionSnapshot = { status: 'checking', user: null, busy: false, error: null };
  let gate: UIApplicationGateSnapshot = { status: 'checking' };
  let disposed = false;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = (next: AuthSessionSnapshot, failure = false) => {
    if (disposed) {
      return;
    }
    snapshot = next;
    const status = failure
      ? 'error'
      : next.status === 'authenticated'
        ? 'ready'
        : next.status === 'checking'
          ? 'checking'
          : 'blocked';
    if (gate.status !== status) {
      gate = { status, ...(failure ? { message: 'AUTH_INITIALIZATION_FAILED' } : {}) };
    }
    listeners.forEach((listener) => listener());
  };
  const project = (value: AuthUser): AuthUser => {
    if (!value || typeof value.userId !== 'string' || !value.userId.trim() || typeof value.userName !== 'string') {
      throw new Error('AUTH_INVALID_USER');
    }
    return {
      userId: value.userId,
      userName: value.userName,
      ...(typeof value.avatar === 'string' ? { avatar: value.avatar } : {}),
    };
  };
  const setUser = (user: AuthUser | null) =>
    publish({
      status: user ? 'authenticated' : 'anonymous',
      user: user ? project(user) : null,
      busy: false,
      error: null,
    });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const unsubscribe = adapter.subscribe?.((user) => {
    // 同一账号仅更新头像/昵称时保持当前会话；若切换了不同账号，先同步清空就绪状态以释放旧账号缓存。
    ++generation;
    if (snapshot.user && user && snapshot.user.userId !== user.userId) {
      setUser(null);
      const current = generation;
      queueMicrotask(() => {
        if (!disposed && current === generation) {
          try {
            setUser(user);
          } catch {
            setUser(null);
          }
        }
      });
    } else {
      try {
        setUser(user);
      } catch {
        setUser(null);
      }
    }
  });
  return {
    getSnapshot: () => snapshot,
    subscribe,
    gate: { getSnapshot: () => gate, subscribe },
    async restore() {
      const current = ++generation;
      publish({ status: 'checking', user: null, busy: false, error: null });
      try {
        const user = await adapter.restore();
        if (current === generation && !disposed) {
          setUser(user);
        }
      } catch {
        if (current === generation) {
          publish({ status: 'anonymous', user: null, busy: false, error: null }, true);
        }
      }
    },
    async signIn(input) {
      if (disposed || snapshot.busy) {
        return;
      }
      const current = ++generation;
      publish({ status: 'anonymous', user: null, busy: true, error: null });
      try {
        const user = await adapter.signIn(input);
        if (current === generation && !disposed) {
          setUser(user);
        }
      } catch {
        if (current === generation) {
          publish({ status: 'anonymous', user: null, busy: false, error: 'sign-in-failed' });
        }
      }
    },
    async signOut() {
      if (disposed) {
        return;
      }
      const current = ++generation;
      // 先立即清掉本地登录状态再请求后端退出接口，即使网络退出失败也不会恢复旧登录态。
      publish({ status: 'anonymous', user: null, busy: true, error: null });
      try {
        await adapter.signOut();
        if (current === generation) {
          setUser(null);
        }
      } catch {
        if (current === generation) {
          publish({ status: 'anonymous', user: null, busy: false, error: 'sign-out-failed' });
        }
      }
    },
    dispose() {
      disposed = true;
      ++generation;
      unsubscribe?.();
      listeners.clear();
      snapshot = { status: 'anonymous', user: null, busy: false, error: null };
      gate = { status: 'blocked' };
    },
  };
}
