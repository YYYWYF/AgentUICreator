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
  expect(url.searchParams.get('redirect_uri')).toBe(h.location.href);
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
