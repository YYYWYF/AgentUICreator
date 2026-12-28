import { getPreviewAgentEnvironment } from '@za38.03/agent-ui-runtime/ui/application/preview-environment';
import {
  attempt,
  consumeCallback,
  inBase,
  isCallback,
  normalizeBase,
  scope,
  signedOut,
  ystConfig,
} from './bootstrap-callback';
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
  const root = normalizeBase(ystConfig.base);
  const loginPath = root + 'login';
  try {
    const target = new URL(path, location.origin);
    if (
      target.origin === location.origin &&
      !target.username &&
      !target.password &&
      inBase(target.pathname, root) &&
      !/^\/\//.test(target.pathname) &&
      !/%(?:25|2f|5c)/i.test(target.pathname) &&
      target.pathname !== loginPath &&
      !target.pathname.startsWith(ystConfig.api + '/')
    ) {
      // Only approved navigation keys and ordinary business anchors can leave this page.
      for (const key of [...target.searchParams.keys()]) {
        if (!ystConfig.returnQuery.includes(key)) target.searchParams.delete(key);
      }
      const anchor = /^#[\p{L}\p{N}._~/-]+$/u.test(target.hash) ? target.hash : '';
      return target.pathname + target.search + anchor;
    }
  } catch {
    /* Fall back to the configured root. */
  }
  return root;
}

function source(agentId?: string) {
  if (!development) return 'application';
  const preview = getPreviewAgentEnvironment(true, agentId);
  if (preview) return preview.type === 'mock' ? 'mock' : 'connected';
  // A handshake for a different Agent must not start application SSO in this tab.
  if (window.__agentUIPreviewEnvironment) return 'connected';
  if (window.__agentUIPreviewEnvironmentReady) return 'application';
  const query = new URLSearchParams(location.search);
  const dock = document.getElementById('agent-ui-creator-dock');
  // A deferred Dock script can restore its open panel after React starts.
  if (!dock && document.querySelector?.('script[data-creator-workspace]')) return 'waiting';
  return query.has('creator-preview') || query.has('creator-dock') || dock?.hasAttribute('data-connecting')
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
  let refresh: string | undefined;
  let serverRenewalUnsupported = false;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  let expiresAt = 0;
  let deadline = 0;
  let currentTask: Promise<void> | undefined;
  let activeRequest: AbortController | undefined;
  let channel: BroadcastChannel | undefined;
  let confirmedAt = 0;
  let locked = false;
  let started = false;

  function stop() {
    ++generation;
    clearTimeout(timer);
    clearTimeout(renewal);
    expiresAt = 0;
    deadline = 0;
    activeRequest?.abort();
    activeRequest = undefined;
    currentTask = undefined;
    refresh = undefined;
    serverRenewalUnsupported = false;
  }
  function single(action: () => Promise<void>) {
    if (currentTask) return currentTask;
    const task = action().finally(() => {
      if (currentTask === task) currentTask = undefined;
    });
    currentTask = task;
    return task;
  }
  async function auth(path: string, init: RequestInit = {}) {
    if (!/^\/(?!\/)[a-z0-9_/-]+$/i.test(ystConfig.api)) throw new Error('YST_CONFIGURATION');
    const abort = new AbortController();
    activeRequest = abort;
    const timeout = setTimeout(() => abort.abort(), 15000);
    try {
      const response = await fetch(ystConfig.api + '/' + path, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: abort.signal,
      });
      const result: unknown = await response.json().catch(() => null);
      return { response, result };
    } finally {
      clearTimeout(timeout);
      if (activeRequest === abort) activeRequest = undefined;
    }
  }
  function canRenew() {
    return ystConfig.renewal === 'server' ? !serverRenewalUnsupported : Boolean(refresh);
  }
  function schedule(expires: unknown) {
    clearTimeout(renewal);
    expiresAt = 0;
    deadline = 0;
    if (typeof expires !== 'number' || !Number.isFinite(expires) || expires <= 0) return;
    const now = Date.now();
    expiresAt = now + expires * 1000;
    const delay = Math.max(1000, expires * 1000 - (canRenew() ? Math.min(60000, expires * 200) : 0));
    deadline = now + delay;
    renewal = setTimeout(wake, Math.min(delay, 2147483647));
  }
  function wake() {
    if (!snapshot.user || source(agentId) !== 'application' || !deadline) return;
    if (Date.now() < deadline) {
      clearTimeout(renewal);
      renewal = setTimeout(wake, Math.min(deadline - Date.now(), 2147483647));
      return;
    }
    void single(() => (canRenew() ? renew(generation) : check(generation)));
  }
  async function renew(current: number) {
    const rotate = async () => {
      if (current !== generation || !snapshot.user) return;
      const { response, result } = await auth('refresh', {
        method: 'POST',
        ...(ystConfig.renewal === 'memory'
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: refresh }) }
          : {}),
      });
      if (current !== generation) return;
      if (!response.ok || !record(result) || result.returnCode !== 'SUC0000' || !record(result.body)) {
        refresh = undefined;
        if (response.status === 403) return block('forbidden');
        if ((response.ok || response.status === 401) && record(result) && result.returnCode === 'AUTH0401') {
          if (ystConfig.renewal === 'server') {
            serverRenewalUnsupported = true;
            // A stateless SDK may still accept the cookie until its original expiry.
            // A status response with a new lifetime supersedes this fallback.
            deadline = expiresAt;
            await check(current, false);
            if (current === generation && deadline > Date.now()) wake();
            return;
          }
          return beginLogin();
        }
        const code = record(result) && typeof result.returnCode === 'string' ? result.returnCode : '';
        return block(Object.hasOwn(failures, code) ? failures[code]! : 'unavailable');
      }
      if (ystConfig.renewal === 'memory') {
        if (typeof result.body.refresh_token !== 'string' || !result.body.refresh_token) return block('invalid');
        refresh = result.body.refresh_token;
      }
      await check(current, false, result.body.expires_in);
    };
    try {
      if (window.navigator?.locks) await window.navigator.locks.request(scope, rotate);
      else await rotate();
    } catch {
      if (current === generation) block('unavailable');
    }
  }
  function lock(at: number, pending = false) {
    if (at < confirmedAt || source(agentId) !== 'application') return;
    stop();
    locked = true;
    consumeCallback();
    try {
      sessionStorage.removeItem(attempt);
      sessionStorage.setItem(signedOut, pending ? 'pending' : String(at));
    } catch {
      return block('storage');
    }
    block('signedOut');
  }
  function receive(event: MessageEvent<unknown>) {
    if (typeof event.data === 'number' && Number.isFinite(event.data)) lock(event.data);
  }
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
    clearTimeout(renewal);
    expiresAt = 0;
    deadline = 0;
    emit({ status: 'anonymous', user: null, busy: false, error: failed ? 'sign-out-failed' : null, issue });
  }
  function grant(user: AuthUser, lifetime?: unknown) {
    if (snapshot.user && snapshot.user.userId !== user.userId) {
      // Revoke the ready epoch even for A → B → A within the same document.
      ++generation;
      refresh = undefined;
      serverRenewalUnsupported = false;
      block('signedOut');
    }
    if (lifetime !== undefined) schedule(lifetime);
    emit({ status: 'authenticated', busy: false, error: null, user });
  }
  function beginLogin() {
    if (!refs || snapshot.busy) return;
    if (source(agentId) === 'mock') {
      locked = false;
      grant(mockUser());
      return;
    }
    if (source(agentId) !== 'application' || window.top !== window.self) return block('external');
    if (!ystConfig.api.startsWith('/') || ystConfig.api.startsWith('//') || ystConfig.api.includes('\\'))
      return block('configuration');
    const target = safeTarget(location.href);
    const loginRedirect = target.split('#', 1)[0] || normalizeBase(ystConfig.base);
    try {
      sessionStorage.setItem(attempt, JSON.stringify({ target, at: Date.now() }));
    } catch {
      return block('storage');
    }
    stop();
    locked = false;
    emit({ status: 'checking', busy: true, error: null, user: null });
    const url = new URL(ystConfig.api + '/login', location.origin);
    url.searchParams.set('redirect_uri', loginRedirect);
    location.assign(url.href);
  }
  function mockUser(): AuthUser {
    return profile({ open_id: 'preview', user_name: 'Preview' })!;
  }
  async function check(current: number, allowRenew = true, lifetime?: unknown, resuming = false) {
    let saved: unknown;
    try {
      const raw = sessionStorage.getItem(attempt);
      saved = raw && JSON.parse(raw);
      const marker = sessionStorage.getItem(signedOut);
      if (locked || (marker && !saved)) return block('signedOut', marker === 'pending');
    } catch {
      return block('storage');
    }
    try {
      if (!/^\/(?!\/)[a-z0-9_/-]+$/i.test(ystConfig.api)) return block('configuration');
      const { response, result } = await auth('current-status');
      if (current !== generation || source(agentId) !== 'application') return;
      const code = record(result) && typeof result.returnCode === 'string' ? result.returnCode : '';
      if (response.status === 403) return block('forbidden');
      if (code === 'AUTH0401' && (response.status === 401 || response.ok)) {
        if (resuming) return lock(Date.now());
        if (saved || callbackPending || sessionStorage.getItem(attempt)) return block('callback');
        if (sessionStorage.getItem(signedOut)) return block('signedOut');
        if (allowRenew && snapshot.user && canRenew()) return renew(current);
        return beginLogin();
      }
      if (!response.ok || code !== 'SUC0000' || !record(result) || !record(result.body)) {
        return block(Object.hasOwn(failures, code) ? failures[code]! : 'unavailable');
      }
      const user = profile(result.body.user_info);
      if (!user) return block('invalid');
      if (callbackPending || saved) {
        const now = Date.now();
        const target =
          record(saved) &&
          typeof saved.target === 'string' &&
          typeof saved.at === 'number' &&
          now - saved.at <= 600000 &&
          now >= saved.at - 60000
            ? saved.target
            : undefined;
        sessionStorage.removeItem(attempt);
        sessionStorage.removeItem(signedOut);
        callbackPending = false;
        const data = consumeCallback();
        confirmedAt = now;
        locked = false;
        if (target !== undefined) {
          history.replaceState(null, '', safeTarget(target));
          refresh = data.refresh;
        } else if (location.pathname === normalizeBase(ystConfig.base) + 'login') {
          history.replaceState(null, '', normalizeBase(ystConfig.base));
        }
        lifetime ??= data.expires;
      }
      grant(user, result.body.expires_in ?? lifetime);
    } catch {
      if (generation === current) block('unavailable');
    }
  }
  async function restore() {
    if (currentTask) return currentTask;
    clearTimeout(timer);
    const current = ++generation;
    const mode = source(agentId);
    previousMode = mode;
    if (mode === 'waiting') {
      emit({ status: 'checking', busy: false, error: null, user: null });
      timer = setTimeout(() => {
        if (current === generation) block('preview');
      }, 10000);
      return;
    }
    if (mode === 'mock') return grant(mockUser());
    if (mode === 'connected') return block('connected');
    await single(() => check(current));
  }
  async function signOut() {
    if (!refs || snapshot.busy) return;
    if (source(agentId) !== 'application') return block('signedOut');
    const at = Date.now();
    lock(at, true);
    const current = generation;
    channel?.postMessage(at);
    emit({ ...snapshot, busy: true });
    try {
      const { response, result } = await auth('logout', { method: 'POST' });
      if (!response.ok || (response.status !== 204 && (!record(result) || result.returnCode !== 'SUC0000'))) {
        throw new Error('YST_LOGOUT');
      }
      if (current !== generation) return;
      try {
        sessionStorage.setItem(signedOut, String(at));
      } catch {
        return block('storage');
      }
      block('signedOut');
    } catch {
      if (current === generation) block('signedOut', true);
    }
  }
  function pageShown(event: PageTransitionEvent) {
    if (!event.persisted) return wake();
    if (!snapshot.user || source(agentId) !== 'application') return;
    // A frozen page may have missed both logout and a subsequent account change.
    void single(() => check(generation, false, undefined, true));
  }
  let previousMode = source(agentId);
  function switchSource() {
    const next = source(agentId);
    if (next === previousMode) return;
    previousMode = next;
    stop();
    emit({ status: 'checking', busy: false, user: null, error: null });
    void restore();
  }
  function retain(release: () => void): AuthSessionService {
    refs++;
    if (refs === 1) {
      if (typeof window.BroadcastChannel === 'function') {
        channel = new window.BroadcastChannel(scope);
        channel.onmessage = receive;
      }
      window.addEventListener('pageshow', pageShown);
      window.addEventListener('focus', wake);
      window.addEventListener('visibilitychange', wake);
    }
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
        throw new Error('YST_PASSWORD_SIGN_IN_UNSUPPORTED');
      },
      retry: () => (snapshot.error ? signOut() : restore()),
      restore: async () => {
        if (!active) return;
        if (started && refs > 1) return currentTask;
        started = true;
        await restore();
      },
      dispose() {
        if (!active) return;
        active = false;
        if (--refs) return;
        stop();
        channel?.close();
        window.removeEventListener('pageshow', pageShown);
        window.removeEventListener('focus', wake);
        window.removeEventListener('visibilitychange', wake);
        listeners.clear();
        window.removeEventListener('agent-ui:preview-connecting', switchSource);
        window.removeEventListener('agent-ui:preview-environment', switchSource);
        release();
      },
    };
  }
  function observe() {
    const current = generation;
    const userId = snapshot.user?.userId;
    if (!userId || gate.status !== 'ready') throw new DOMException('Session unavailable', 'AbortError');
    const valid = () => current === generation && userId === snapshot.user?.userId && source(agentId) === 'application';
    return async (response: Response) => {
      if (!valid()) throw new DOMException('Session changed', 'AbortError');
      if (response.status !== 401) return;
      const body: unknown = response.headers.get('content-type')?.includes('json')
        ? await response
            .clone()
            .json()
            .catch(() => null)
        : null;
      if (!valid()) return;
      const code = record(body) && typeof body.returnCode === 'string' ? body.returnCode : '';
      if (Object.hasOwn(failures, code)) {
        stop();
        return block(failures[code]!);
      }
      await single(() => check(current));
    };
  }
  return { retain, observe };
}

function channelKey(agentId?: string) {
  return development ? (agentId ?? '') : scope;
}

/** Bind an approved application transport. Never replay writes or consume a successful stream. */
export function ystFetch(agentId?: string, transport: typeof fetch = globalThis.fetch.bind(globalThis)): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.origin);
    const mode = source(agentId);
    if (
      mode === 'waiting' ||
      (development && window.__agentUIPreviewEnvironment && !getPreviewAgentEnvironment(true, agentId))
    )
      throw new DOMException('Preview unavailable', 'AbortError');
    if (mode !== 'application') {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.delete('authorization');
      headers.delete('cookie');
      return transport(input, { ...init, headers, credentials: 'omit' });
    }
    if (url.origin !== location.origin || url.pathname.startsWith(ystConfig.api + '/')) return transport(input, init);
    const observe = channels.get(channelKey(agentId))?.observe();
    const response = await transport(input, { ...init, credentials: 'same-origin' });
    if (!response.redirected && (!response.url || new URL(response.url).origin === location.origin))
      await observe?.(response);
    return response;
  };
}

export function acquireYstSession(agentId?: string) {
  const key = channelKey(agentId);
  const client = channels.get(key) ?? createYstClient(agentId);
  channels.set(key, client);
  return client.retain(() => channels.delete(key));
}
