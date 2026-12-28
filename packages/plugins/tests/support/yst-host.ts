import { vi } from 'vitest';

/** A per-tab browser double. Never stores actual credentials or contacts a service. */
export function testTab(start = 'https://app.test/base/thread?item=2#notes') {
  const storage = new Map<string, string>();
  const location = new URL(start);
  const navigate = vi.fn<(url: string) => void>();
  return {
    location: Object.assign(location, { assign: navigate, replace: navigate }),
    history: { replaceState: vi.fn((_state: unknown, _title: string, url: string) => {
      location.href = new URL(url, location).href;
    }) },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    navigate,
    storage,
  };
}

export function statusResponse(id = 'user-A') {
  return Response.json({ returnCode: 'SUC0000', body: { user_info: {
    open_id: id, user_name: '测试', employee_id: '001', sap_id: '002', yst_id: '003',
    org_id: 'org', org_name: '研发', org_path: '/研发', path_id: 'path',
    user_type: 'staff', platform_user_type: 'user', private_field: 'omit',
  } } });
}

/** Hold a request across logout, account replacement or a preview source switch. */
export function pendingResponse() {
  let send!: (value: Response) => void;
  const promise = new Promise<Response>(resolve => { send = resolve; });
  return { promise, send };
}
