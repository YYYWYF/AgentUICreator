import { getPreviewAgentEnvironment } from '@za38.03/agent-ui-runtime/ui/application/preview-environment';
import { attempt, consumeCallback, isCallback, landing, scope, signedOut, ystConfig } from './bootstrap-callback';
import type { AuthSessionService, AuthSessionSnapshot, AuthUser, LoginIssue, YstUser } from './session';

declare const process: { env: { NODE_ENV?: string } };
const development = process.env.NODE_ENV === 'development';
const channels = new Map<string, ReturnType<typeof createYstClient>>();
type Fields = Record<string, unknown>;
const record = (o: unknown): o is Fields => typeof o === 'object' && o !== null && !Array.isArray(o);

export function profile(data: unknown): AuthUser | null {
  if (!record(data) || typeof data.open_id !== 'string' || !data.open_id.trim()) return null;
  const yst: YstUser = { openId: data.open_id, userName: typeof data.user_name === 'string' ? data.user_name : '' };
  for (const field of [
    'sapId',
    'employeeId',
    'ystId',
    'orgId',
    'orgName',
    'orgPath',
    'pathId',
    'userType',
    'platformUserType',
    'avatarUrl',
  ] as const) {
    const value = data[field.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())];
    if (typeof value === 'string' && value.trim()) yst[field] = value;
  }
  return {
    userId: yst.openId,
    userName: yst.userName,
    displayId: yst.employeeId ?? yst.sapId ?? null,
    ...(yst.avatarUrl ? { avatar: yst.avatarUrl } : {}),
    yst,
  };
}

function safeTarget(path: string) {
  try {
    const target = new URL(path, location.origin);
    if (
      target.origin === location.origin &&
      !target.username &&
      !target.password &&
      target.pathname.startsWith(ystConfig.base) &&
      !/^\/\//.test(target.pathname) &&
      !/%(?:25|2f|5c)/i.test(target.pathname) &&
      target.pathname !== landing &&
      !target.pathname.startsWith(ystConfig.api + '/')
    ) {
      return target.pathname + target.search + target.hash;
    }
  } catch {
    /* Fall back to the configured root. */
  }
  return ystConfig.base;
}

function source(agentId?: string) {
  if (!development) return 'application';
  const preview = getPreviewAgentEnvironment(true, agentId);
  if (preview) return preview.type === 'mock' ? 'mock' : 'connected';
  if (window.__agentUIPreviewEnvironmentReady) return 'application';
  const query = new URLSearchParams(location.search);
  return query.has('creator-preview') ||
    query.has('creator-dock') ||
    document.getElementById('agent-ui-creator-dock')?.hasAttribute('data-connecting')
    ? 'waiting'
    : 'application';
}

const failures: Record<string, LoginIssue> = {
  AUTH0402: 'invalid',
  AUTH0403: 'callback',
  AUTH0404: 'configuration',
  AUTH0500: 'configuration',
  AUTH0501: 'unavailable',
};

/** One session per Host authentication realm. Agent workspaces remain independent. */
export function createYstClient(agentId?: string) {
  let generation = 0;
  let refs = 0;
  let callbackPending = isCallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let snapshot: AuthSessionSnapshot = { status: 'checking', busy: false, error: null, user: null };
  let gate: ReturnType<AuthSessionService['gate']['getSnapshot']> = { status: 'checking' };
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  function emit(next: AuthSessionSnapshot) {
    snapshot = next;
    const status = next.status === 'authenticated' ? 'ready' : next.status === 'checking' ? 'checking' : 'blocked';
    if (gate.status !== status) gate = { status };
    listeners.forEach((listener) => listener());
  }
  function block(issue: LoginIssue, failed = false) {
    emit({ status: 'anonymous', user: null, busy: false, error: failed ? 'sign-out-failed' : null, issue });
  }
  function grant(user: AuthUser) {
    if (snapshot.user && snapshot.user.userId !== user.userId) block('signedOut');
    emit({ status: 'authenticated', busy: false, error: null, user });
  }
  function beginLogin() {
    if (source(agentId) === 'mock') {
      grant(mockUser());
      return;
    }
    if (source(agentId) !== 'application' || window.top !== window.self) return block('external');
    if (!ystConfig.api.startsWith('/') || ystConfig.api.startsWith('//') || ystConfig.api.includes('\\'))
      return block('configuration');
    const target = safeTarget(location.href);
    try {
      sessionStorage.setItem(attempt, JSON.stringify({ target, at: Date.now() }));
    } catch {
      return block('storage');
    }
    ++generation;
    emit({ status: 'checking', busy: true, error: null, user: null });
    const url = new URL(ystConfig.api + '/login', location.origin);
    url.searchParams.set('redirect_uri', new URL(target, location.origin).href);
    location.assign(url.href);
  }
  function mockUser(): AuthUser {
    return profile({ open_id: 'preview', user_name: 'Preview' })!;
  }
  async function check(current: number) {
    let saved: unknown;
    try {
      const raw = sessionStorage.getItem(attempt);
      saved = raw && JSON.parse(raw);
      if (sessionStorage.getItem(signedOut) && !saved) return block('signedOut');
    } catch {
      return block('storage');
    }
    try {
      if (!/^\/(?!\/)[a-z0-9_/-]+$/i.test(ystConfig.api)) return block('configuration');
      const response = await fetch(ystConfig.api + '/current-status', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      });
      const result: unknown = await response.json().catch(() => null);
      if (current !== generation || source(agentId) !== 'application') return;
      const code = record(result) && typeof result.returnCode === 'string' ? result.returnCode : '';
      if (response.status === 403) return block('forbidden');
      if (code === 'AUTH0401' && (response.status === 401 || response.ok)) {
        if (saved || callbackPending) return block('callback');
        return beginLogin();
      }
      if (!response.ok || code !== 'SUC0000' || !record(result) || !record(result.body)) {
        return block(Object.hasOwn(failures, code) ? failures[code]! : 'unavailable');
      }
      const user = profile(result.body.user_info);
      if (!user) return block('invalid');
      if (callbackPending || saved) {
        if (
          !record(saved) ||
          typeof saved.target !== 'string' ||
          typeof saved.at !== 'number' ||
          Date.now() - saved.at > 600000 ||
          Date.now() < saved.at
        )
          return block('callback');
        sessionStorage.removeItem(attempt);
        sessionStorage.removeItem(signedOut);
        history.replaceState(null, '', safeTarget(saved.target));
        callbackPending = false;
        consumeCallback();
      }
      grant(user);
    } catch {
      if (generation === current) block('unavailable');
    }
  }
  async function restore() {
    clearTimeout(timer);
    const current = ++generation;
    const mode = source(agentId);
    if (mode === 'waiting') {
      emit({ status: 'checking', busy: false, error: null, user: null });
      timer = setTimeout(() => {
        if (current === generation) block('preview');
      }, 10000);
      return;
    }
    if (mode === 'mock') return grant(mockUser());
    if (mode === 'connected') return block('external');
    await check(current);
  }
  async function signOut() {
    const current = ++generation;
    block('signedOut');
    if (source(agentId) !== 'application') return;
    try {
      sessionStorage.removeItem(attempt);
      sessionStorage.setItem(signedOut, '1');
      const result = await fetch(ystConfig.api + '/logout', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
      });
      if (!result.ok) throw new Error('YST_LOGOUT');
      if (result.status !== 204) {
        const body: unknown = await result.json();
        if (!record(body) || body.returnCode !== 'SUC0000') throw new Error('YST_LOGOUT');
      }
    } catch {
      if (current === generation) block('signedOut', true);
    }
  }
  let previousMode = source(agentId);
  function switchSource() {
    const next = source(agentId);
    if (next === previousMode) return;
    previousMode = next;
    ++generation;
    emit({ status: 'checking', busy: false, user: null, error: null });
    void restore();
  }
  function retain(release: () => void): AuthSessionService {
    refs++;
    if (development) {
      window.addEventListener('agent-ui:preview-connecting', switchSource);
      window.addEventListener('agent-ui:preview-environment', switchSource);
    }
    let active = true;
    return {
      subscribe,
      getSnapshot: () => snapshot,
      gate: { subscribe, getSnapshot: () => gate },
      beginLogin,
      signOut,
      async signIn() {
        beginLogin();
      },
      retry: () => (snapshot.error ? signOut() : restore()),
      restore: async () => {
        if (refs === 1) await restore();
      },
      dispose() {
        if (!active) return;
        active = false;
        if (--refs) return;
        ++generation;
        clearTimeout(timer);
        listeners.clear();
        window.removeEventListener('agent-ui:preview-connecting', switchSource);
        window.removeEventListener('agent-ui:preview-environment', switchSource);
        release();
      },
    };
  }
  return { retain };
}

export function acquireYstSession(agentId?: string) {
  const key = development ? (agentId ?? '') : scope;
  const client = channels.get(key) ?? createYstClient(agentId);
  channels.set(key, client);
  return client.retain(() => channels.delete(key));
}
