/** Import before React, telemetry and application modules. No business imports. */
export const ystConfig: {
  base: string;
  api: string;
  returnQuery: readonly string[];
  renewal: 'server' | 'memory';
} = { base: '/', api: '/api/auth', returnQuery: ['threadId', 'view', 'item', 'q'], renewal: 'server' };

export function normalizeBase(base: string) {
  const clean = base.startsWith('/') ? base : '/' + base;
  return clean.endsWith('/') ? clean : clean + '/';
}

export function inBase(pathname: string, base = ystConfig.base) {
  const root = normalizeBase(base);
  return root === '/' ? pathname.startsWith('/') : pathname === root.slice(0, -1) || pathname.startsWith(root);
}

export const landing = normalizeBase(ystConfig.base) + 'login';
export const scope = 'yst:' + normalizeBase(ystConfig.base) + ':' + ystConfig.api;
export const attempt = scope + ':attempt';
export const signedOut = scope + ':signed-out';
let refresh: string | undefined;
let expires: number | undefined;
export let isCallback = typeof window !== 'undefined' && window.location.pathname === landing;
if (isCallback) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  window.history.replaceState(null, '', landing);
  expires = Number(params.get('expires_in')) || undefined;
  if (ystConfig.renewal === 'memory') {
    refresh = params.get('refresh_token') || undefined;
  }
}

/** Only the first confirmed callback may consume the in-memory renewal data. */
export function consumeCallback() {
  isCallback = false;
  const value = { refresh, expires };
  refresh = undefined;
  expires = undefined;
  return value;
}
