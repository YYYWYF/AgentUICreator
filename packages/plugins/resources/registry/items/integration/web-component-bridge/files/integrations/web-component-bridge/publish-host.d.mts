export function sourceDigest(root: string): Promise<string>;
export function publishHost(root: string, expectedDigest: string): Promise<{ status: 'passed' | 'stale' | 'unbound'; bundleHash?: string; target?: string }>;
