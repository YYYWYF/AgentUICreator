import { afterEach, expect, it, vi } from 'vitest';
import { pendingResponse, statusResponse, testTab } from './support/yst-host';

const disposals: (() => void)[] = [];
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function host(start?: string, dev = false) {
  const tab = testTab(start);
  const browser = Object.assign(new EventTarget(), tab);
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('location', tab.location);
  vi.stubGlobal('history', tab.history);
  vi.stubGlobal('sessionStorage', tab.sessionStorage);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  vi.stubEnv('NODE_ENV', dev ? 'development' : 'production');
  const config = await import('../src/plugins/yst-login/adapters/project-support/services/auth/bootstrap-callback');
  const api = await import('../src/plugins/yst-login/adapters/project-support/services/auth/yst-client');
  const session = api.acquireYstSession();
  disposals.push(session.dispose);
  return { ...tab, browser, session, request, config, api };
}

it('delegates sign in once and refuses repeated anonymous navigation', async () => {
  const h = await host();
  h.request.mockImplementation(async () => Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  expect(h.navigate).toHaveBeenCalledTimes(1);
  const url = new URL(h.navigate.mock.calls[0]![0]);
  expect(url.pathname).toBe('/api/auth/login');
  expect(url.searchParams.get('redirect_uri')).toBe('/base/thread?item=2');
  expect(JSON.parse(h.storage.get(h.config.attempt)!).target).toBe('/base/thread?item=2#notes');
  await h.session.restore();
  expect(h.navigate).toHaveBeenCalledTimes(1);
  expect(h.session.gate.getSnapshot().status).toBe('blocked');
});

it.each([['AUTH0402','invalid'], ['AUTH0403','callback'], ['AUTH0404','configuration'],
  ['AUTH0500','configuration'], ['AUTH0501','unavailable'], ['other','unavailable']])(
  'does not navigate on a 401 containing %s', async (returnCode, issue) => {
    const h = await host();
    h.request.mockResolvedValue(Response.json({ returnCode }, { status: 401 }));
    await h.session.restore();
    expect(h.session.getSnapshot().issue).toBe(issue);
    expect(h.navigate).not.toHaveBeenCalled();
  });

it.each(['//bad.test/x', '/%2Fbad.test', 'https://bad.test/', '/login', '/base/thread?q=1#notes'])(
  'scrubs the callback and only restores safe targets: %s', async target => {
    const h = await host('https://app.test/login#access_token=unused&refresh_token=unused');
    expect(h.location.hash).toBe('');
    h.sessionStorage.setItem(h.config.attempt, JSON.stringify({ target, at: Date.now() }));
    h.request.mockResolvedValue(statusResponse());
    await h.session.restore();
    expect(h.location.href).toBe('https://app.test' + (target.startsWith('/base/') ? target : '/'));
    expect(h.session.getSnapshot().user?.yst).toEqual({
      openId: 'user-A', userName: '测试', employeeId: '001', sapId: '002', ystId: '003',
      orgId: 'org', orgName: '研发', orgPath: '/研发', pathId: 'path', userType: 'staff', platformUserType: 'user',
    });
    expect(h.storage.size).toBe(0);
  });

it('ignores a status response arriving after sign out', async () => {
  const h = await host();
  const delay = pendingResponse();
  h.request.mockReturnValueOnce(delay.promise).mockResolvedValueOnce(new Response(null, { status: 204 }));
  const restore = h.session.restore();
  await h.session.signOut();
  delay.send(statusResponse());
  await restore;
  await h.session.restore();
  expect(h.session.getSnapshot().issue).toBe('signedOut');
  expect(h.request).toHaveBeenCalledTimes(2);
});

it('keeps Dock pending and mock isolated from real authentication', async () => {
  const h = await host('https://app.test/?creator-dock', true);
  await h.session.restore();
  expect(h.session.gate.getSnapshot().status).toBe('checking');
  Object.assign(h.browser, { __agentUIPreviewEnvironment: { type: 'mock', identity: 'm' } });
  h.browser.dispatchEvent(new Event('agent-ui:preview-environment'));
  expect(h.session.gate.getSnapshot().status).toBe('ready');
  expect(h.request).not.toHaveBeenCalled();
  expect(h.navigate).not.toHaveBeenCalled();
});

it('ignores a late anonymous result on opening a Dock without a preview query', async () => {
  const h = await host(undefined, true);
  const delay = pendingResponse();
  h.request.mockReturnValue(delay.promise);
  const loading = h.session.restore();
  vi.stubGlobal('document', { getElementById: () => ({ hasAttribute: () => true }) });
  h.browser.dispatchEvent(new Event('agent-ui:preview-connecting'));
  delay.send(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await loading;
  expect(h.navigate).not.toHaveBeenCalled();
  expect(h.session.gate.getSnapshot().status).toBe('checking');
});

it('ignores spoofed preview signals in production', async () => {
  const h = await host('https://app.test/?creator-preview');
  Object.assign(h.browser, { __agentUIPreviewEnvironment: { type: 'mock', identity: 'm' } });
  h.request.mockResolvedValue(new Response('<html></html>'));
  await h.session.restore();
  expect(h.request).toHaveBeenCalledOnce();
  expect(h.session.getSnapshot().issue).toBe('unavailable');
});

it('coalesces trusted business 401s and never replays writes', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse());
  await h.session.restore();
  const delay = pendingResponse();
  h.request.mockReturnValue(delay.promise);
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
  const api = h.api.ystFetch(undefined, send);
  await api('https://other.test/data');
  expect(h.request).toHaveBeenCalledTimes(1);
  const calls = Promise.all([api('/chat', { method: 'POST' }), api('/history')]);
  await vi.waitFor(() => expect(h.request).toHaveBeenCalledTimes(2));
  delay.send(statusResponse());
  expect((await calls).map(r => r.status)).toEqual([401, 401]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(h.request).toHaveBeenCalledTimes(2);
  expect(h.navigate).not.toHaveBeenCalled();
});

it('prevents an external preview 401 from entering application auth', async () => {
  const h = await host(undefined, true);
  Object.assign(h.browser, { __agentUIPreviewEnvironment: { type: 'connected', identity: 'other' } });
  const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
  await h.api.ystFetch(undefined, send)('/history', { credentials: 'include', headers: { Authorization: 'test' } });
  const init = send.mock.calls[0]![1];
  expect(init?.credentials).toBe('omit');
  expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  expect(h.request).not.toHaveBeenCalled();
});

it('renews from a server-managed lifetime and discards stale refresh after sign out', async () => {
  vi.useFakeTimers();
  const h = await host();
  const delay = pendingResponse();
  h.request.mockResolvedValueOnce(Response.json({
    returnCode: 'SUC0000', body: { user_info: { open_id: 'A' }, expires_in: 10 },
  })).mockReturnValueOnce(delay.promise).mockResolvedValueOnce(new Response(null, { status: 204 }));
  await h.session.restore();
  await vi.advanceTimersByTimeAsync(8001);
  expect(h.request.mock.calls[1]?.[0]).toBe('/api/auth/refresh');
  expect(h.request.mock.calls[1]?.[1]?.body).toBeUndefined();
  await h.session.signOut();
  delay.send(Response.json({ returnCode: 'SUC0000', body: { expires_in: 60 } }));
  await vi.advanceTimersByTimeAsync(61000);
  expect(h.request).toHaveBeenCalledTimes(3);
  expect(h.session.gate.getSnapshot().status).toBe('blocked');
});

it('synchronously locks a receiving tab before its immediate reload', async () => {
  const h = await host();
  h.session.dispose();
  let receive: (event: MessageEvent<number>) => void = () => { throw new Error('missing listener'); };
  Object.assign(h.browser, { BroadcastChannel: class {
    set onmessage(f: typeof receive) { receive = f; }
    close() {}
  } });
  const session = h.api.acquireYstSession();
  h.request.mockResolvedValueOnce(statusResponse());
  await session.restore();
  receive(new MessageEvent('message', { data: Date.now() }));
  expect(h.storage.has(h.config.signedOut)).toBe(true);
  session.dispose();
  const reload = h.api.acquireYstSession();
  await reload.restore();
  expect(reload.getSnapshot().issue).toBe('signedOut');
  expect(h.request).toHaveBeenCalledOnce();
  reload.dispose();
});

it('rejects stale business results after the account is revoked', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse()).mockResolvedValueOnce(new Response(null, { status: 204 }));
  await h.session.restore();
  const delay = pendingResponse();
  const response = h.api.ystFetch(undefined, () => delay.promise)('/history');
  await h.session.signOut();
  delay.send(new Response('old'));
  await expect(response).rejects.toMatchObject({ name: 'AbortError' });
});

it('re-authenticates after reload in memory mode without a local refresh credential', async () => {
  vi.useFakeTimers();
  const h = await host();
  h.config.ystConfig.renewal = 'memory';
  h.request.mockResolvedValueOnce(Response.json({
    returnCode: 'SUC0000', body: { user_info: { open_id: 'A' }, expires_in: 10 },
  })).mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  await vi.advanceTimersByTimeAsync(10001);
  expect(h.request.mock.calls.map(args => args[0])).toEqual(['/api/auth/current-status', '/api/auth/current-status']);
  expect(h.navigate).toHaveBeenCalledOnce();
  expect(JSON.stringify([...h.storage])).not.toMatch(/token/);
});

it('times out a missing Dock handshake without falling back to application credentials', async () => {
  vi.useFakeTimers();
  const h = await host('https://app.test/?creator-dock', true);
  await h.session.restore();
  await vi.advanceTimersByTimeAsync(10001);
  expect(h.session.getSnapshot().issue).toBe('preview');
  expect(h.request).not.toHaveBeenCalled();
  expect(h.navigate).not.toHaveBeenCalled();
});

it('does not treat a consumed callback as a new one on the next mount', async () => {
  const h = await host('https://app.test/login#access_token=unused');
  h.storage.set(h.config.attempt, JSON.stringify({ target: '/first', at: Date.now() }));
  h.request.mockImplementation(async () => statusResponse());
  await h.session.restore();
  h.session.dispose();
  const second = h.api.acquireYstSession();
  disposals.push(second.dispose);
  await second.restore();
  expect(second.gate.getSnapshot().status).toBe('ready');
  expect(h.history.replaceState).toHaveBeenCalledTimes(2);
});

it.each(['offline', 'forbidden', 'empty', 'no-user', 'non-json'])('blocks %s without starting SSO', async state => {
  const h = await host();
  if (state === 'offline') h.request.mockRejectedValue(new TypeError('offline'));
  else if (state === 'forbidden') h.request.mockResolvedValue(new Response(null, { status: 403 }));
  else if (state === 'empty') h.request.mockResolvedValue(new Response(null, { status: 204 }));
  else if (state === 'no-user') h.request.mockResolvedValue(Response.json({ returnCode: 'SUC0000', body: {} }));
  else h.request.mockResolvedValue(new Response('<html></html>'));
  await h.session.restore();
  expect(h.session.gate.getSnapshot().status).toBe('blocked');
  expect(h.session.getSnapshot().issue).toBe(state === 'forbidden' ? 'forbidden' : state === 'no-user' ? 'invalid' : 'unavailable');
  expect(h.navigate).not.toHaveBeenCalled();
});

it('clears local identity before a failed sign out and retries only logout', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse())
    .mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0501' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await h.session.restore();
  await h.session.signOut();
  expect(h.session.getSnapshot()).toMatchObject({ user: null, error: 'sign-out-failed' });
  await h.session.retry?.();
  expect(h.session.getSnapshot()).toMatchObject({ user: null, error: null, issue: 'signedOut' });
  expect(h.request.mock.calls.map(args => args[0])).toEqual(['/api/auth/current-status', '/api/auth/logout', '/api/auth/logout']);
});

it('does not navigate or query the application for an unselected preview Agent', async () => {
  const h = await host(undefined, true);
  Object.assign(h.browser, {
    __agentUIPreviewEnvironment: { type: 'mock', identity: 'mock-a', agentId: 'A' },
    __agentUIPreviewEnvironmentReady: true,
  });
  h.request.mockResolvedValue(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  const selected = h.api.acquireYstSession('A');
  const other = h.api.acquireYstSession('B');
  disposals.push(selected.dispose, other.dispose);
  await Promise.all([selected.restore(), other.restore()]);
  expect(selected.gate.getSnapshot().status).toBe('ready');
  expect(other.gate.getSnapshot().status).toBe('blocked');
  expect(h.request).not.toHaveBeenCalled();
  expect(h.navigate).not.toHaveBeenCalled();
});

it.each([true, false])('starts at most one navigation for simultaneous Agents (development %s)', async dev => {
  const h = await host(undefined, dev);
  const second = h.api.acquireYstSession('B');
  disposals.push(second.dispose);
  h.request.mockImplementation(async () => Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await Promise.all([h.session.restore(), second.restore()]);
  expect(h.navigate).toHaveBeenCalledOnce();
});

it('revokes old requests even if the same account returns after an identity change', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse()).mockResolvedValueOnce(statusResponse('B')).mockResolvedValueOnce(statusResponse());
  await h.session.restore();
  const phases: string[] = [];
  h.session.gate.subscribe(() => phases.push(h.session.gate.getSnapshot().status));
  const late = pendingResponse();
  const old = h.api.ystFetch(undefined, () => late.promise)('/history');
  const check = h.api.ystFetch(undefined, async () => new Response(null, { status: 401 }));
  await check('/chat');
  await check('/chat');
  expect(phases).toEqual(['blocked', 'ready', 'blocked', 'ready']);
  late.send(new Response('stale history'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
});

it('keeps logout failure retryable after reload without restoring a stale cookie', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse()).mockRejectedValueOnce(new Error('offline'));
  await h.session.restore();
  await h.session.signOut();
  h.session.dispose();
  const reload = h.api.acquireYstSession();
  disposals.push(reload.dispose);
  await reload.restore();
  expect(reload.getSnapshot().error).toBe('sign-out-failed');
  h.request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await reload.retry?.();
  expect(h.request.mock.calls.map(c => c[0])).toEqual(['/api/auth/current-status', '/api/auth/logout', '/api/auth/logout']);
});

it('rechecks a restored back-forward cache page and locks on missed logout', async () => {
  const h = await host();
  h.request.mockResolvedValueOnce(statusResponse()).mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  h.browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await vi.waitFor(() => expect(h.session.getSnapshot().issue).toBe('signedOut'));
  expect(h.storage.has(h.config.signedOut)).toBe(true);
  expect(h.navigate).not.toHaveBeenCalled();
});

it('waits for deferred Dock startup then authenticates when the panel stays closed', async () => {
  const h = await host(undefined, true);
  vi.stubGlobal('document', { getElementById: () => null, querySelector: () => ({}) });
  await h.session.restore();
  expect(h.request).not.toHaveBeenCalled();
  h.request.mockResolvedValueOnce(statusResponse());
  vi.stubGlobal('document', { getElementById: () => ({ hasAttribute: () => false }) });
  h.browser.dispatchEvent(new Event('agent-ui:preview-connecting'));
  await vi.waitFor(() => expect(h.session.gate.getSnapshot().status).toBe('ready'));
  expect(h.request).toHaveBeenCalledOnce();
});

it('does not put credential fragments in the saved target or send them to login', async () => {
  const h = await host('https://app.test/orders#access_token=test-only');
  h.request.mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  expect(h.navigate).toHaveBeenCalledOnce();
  expect(JSON.stringify([h.navigate.mock.calls, ...h.storage])).not.toContain('test-only');
  await expect(h.session.signIn({ account: '', password: '' })).rejects.toThrow('YST_PASSWORD_SIGN_IN_UNSUPPORTED');
});

it('keeps connected preview blocked until the application connection is explicitly restored', async () => {
  const h = await host(undefined, true);
  Object.assign(h.browser, { __agentUIPreviewEnvironment: { type: 'connected', identity: 'other' } });
  await h.session.restore();
  expect(h.session.getSnapshot().issue).toBe('connected');
  expect(h.request).not.toHaveBeenCalled();
  h.request.mockResolvedValueOnce(statusResponse());
  Object.assign(h.browser, { __agentUIPreviewEnvironment: undefined, __agentUIPreviewEnvironmentReady: true });
  h.browser.dispatchEvent(new Event('agent-ui:preview-environment'));
  await vi.waitFor(() => expect(h.session.gate.getSnapshot().status).toBe('ready'));
});

it('rejects business requests before restore and during local lockout', async () => {
  const h = await host();
  const send = vi.fn<typeof fetch>();
  const request = h.api.ystFetch(undefined, send);
  await expect(request('/chat')).rejects.toMatchObject({ name: 'AbortError' });
  h.request.mockResolvedValueOnce(statusResponse()).mockRejectedValueOnce(new Error('offline'));
  await h.session.restore();
  await h.session.signOut();
  await expect(request('/history')).rejects.toMatchObject({ name: 'AbortError' });
  expect(send).not.toHaveBeenCalled();
});

it('preserves approved route keys but drops preview controls and arbitrary identity fields', async () => {
  const h = await host('https://app.test/work?threadId=abc&creator-dock&open_id=private&%61ccess_token=test#notes');
  h.request.mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  const login = new URL(h.navigate.mock.calls[0]![0]);
  expect(login.searchParams.get('redirect_uri')).toBe('/work?threadId=abc');
  expect(JSON.parse(h.storage.get(h.config.attempt)!).target).toBe('/work?threadId=abc#notes');
  expect(JSON.stringify([...h.storage])).not.toMatch(/creator-dock|private|token/);
});

it('falls back to status check without kicking the user when server-managed refresh returns AUTH0401 on a stateless SDK', async () => {
  vi.useFakeTimers();
  const h = await host('https://app.test/login#access_token=ignored&refresh_token=ignored&expires_in=10');
  h.storage.set(h.config.attempt, JSON.stringify({ target: '/work', at: Date.now() }));
  h.request
    .mockResolvedValueOnce(statusResponse())
    .mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }))
    .mockResolvedValueOnce(statusResponse());
  await h.session.restore();
  expect(h.location.pathname).toBe('/work');
  await vi.advanceTimersByTimeAsync(8001);
  expect(h.request.mock.calls.map(c => c[0])).toEqual(['/api/auth/current-status', '/api/auth/refresh', '/api/auth/current-status']);
  expect(h.session.gate.getSnapshot().status).toBe('ready');
  expect(h.navigate).not.toHaveBeenCalled();
  h.request.mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await vi.advanceTimersByTimeAsync(1998);
  expect(h.request).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(h.request.mock.calls[3]?.[0]).toBe('/api/auth/current-status');
  expect(h.session.gate.getSnapshot().status).not.toBe('ready');
  expect(h.navigate).toHaveBeenCalledOnce();
});

it('recovers authenticated sessions on direct /login visits, slow SSO callbacks, or slight clock skew', async () => {
  const direct = await host('https://app.test/login');
  direct.request.mockResolvedValueOnce(statusResponse());
  await direct.session.restore();
  expect(direct.session.gate.getSnapshot().status).toBe('ready');
  expect(direct.location.pathname).toBe('/');
  direct.session.dispose();

  const slow = await host('https://app.test/login#access_token=unused');
  slow.storage.set(slow.config.attempt, JSON.stringify({ target: '/work', at: Date.now() - 900000 }));
  slow.request.mockResolvedValueOnce(statusResponse());
  await slow.session.restore();
  expect(slow.session.gate.getSnapshot().status).toBe('ready');
  expect(slow.location.pathname).toBe('/');
  expect(slow.storage.has(slow.config.attempt)).toBe(false);
  slow.session.dispose();

  const skew = await host('https://app.test/login#access_token=unused');
  skew.storage.set(skew.config.attempt, JSON.stringify({ target: '/work', at: Date.now() + 10000 }));
  skew.request.mockResolvedValueOnce(statusResponse());
  await skew.session.restore();
  expect(skew.session.gate.getSnapshot().status).toBe('ready');
  expect(skew.location.pathname).toBe('/work');
});

it('preserves scheduled renewal across same-user status rechecks when current-status omits expires_in', async () => {
  vi.useFakeTimers();
  const h = await host();
  h.request
    .mockResolvedValueOnce(Response.json({ returnCode: 'SUC0000', body: { user_info: { open_id: 'A' }, expires_in: 10 } }))
    .mockResolvedValueOnce(statusResponse('A'))
    .mockResolvedValueOnce(Response.json({ returnCode: 'SUC0000', body: { expires_in: 60 } }))
    .mockResolvedValueOnce(statusResponse('A'));
  await h.session.restore();
  await vi.advanceTimersByTimeAsync(2000);
  await h.api.ystFetch(undefined, async () => new Response(null, { status: 401 }))('/history');
  expect(h.request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(6500);
  expect(h.request.mock.calls[2]?.[0]).toBe('/api/auth/refresh');
});

it('normalizes subpath base without trailing slash and blocks sibling-prefix targets', async () => {
  const h = await host('https://app.test/app-other/secret');
  h.config.ystConfig.base = '/app';
  expect(h.config.normalizeBase('/app')).toBe('/app/');
  expect(h.config.inBase('/app', '/app')).toBe(true);
  expect(h.config.inBase('/app/thread', '/app')).toBe(true);
  expect(h.config.inBase('/app-other/secret', '/app')).toBe(false);
  h.request.mockResolvedValueOnce(Response.json({ returnCode: 'AUTH0401' }, { status: 401 }));
  await h.session.restore();
  const login = new URL(h.navigate.mock.calls[0]![0]);
  expect(login.searchParams.get('redirect_uri')).toBe('/app/');
});
