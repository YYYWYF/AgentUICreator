import { build, createServer } from 'vite';
import { watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishHost, sourceDigest } from './publish-host.mjs';

const root = path.resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const configFile = fileURLToPath(new URL('./vite.config.ts', import.meta.url));
let dirty = true;
let running = false;
let closed = false;
let timer;
let cycle = Promise.resolve();
let previousDigest;
async function rebuild() {
  if (running || closed) return;
  running = true;
  try {
    while (dirty && !closed) {
      dirty = false;
      try {
        const expected = await sourceDigest(root);
        if (expected === previousDigest) continue;
        previousDigest = expected;
        await build({ root, configFile });
        if (closed) break;
        const result = await publishHost(root, expected);
        console.log(`AGENT_UI_HOST_UPDATE_${result.status.toUpperCase()}`);
        if (result.status === 'stale') dirty = true;
      } catch (error) { console.error('AGENT_UI_BUILD_FAILED', error); }
    }
  } finally { running = false; }
}
function schedule() {
  dirty = true;
  if (closed || running) return;
  clearTimeout(timer);
  timer = setTimeout(() => { cycle = rebuild(); }, 100);
}
// Recursive fs.watch is supported on Windows/macOS and Linux by the supported
// modern Node versions. Watch source directly so dependency-graph changes and
// edits made during publication cannot fall between incremental build cycles.
const watchers = [
  watch(path.join(root, 'src'), { recursive: true }, schedule),
  watch(path.join(root, 'scripts'), { recursive: true }, schedule),
  watch(root, (_event, filename) => {
    const name = filename?.toString();
    if (!name || ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json', 'tsconfig.json', 'vite.config.ts'].includes(name) || /^\.env(?:\.|$)/u.test(name)) schedule();
  }),
];
const preview = process.argv.includes('--watch-only') ? undefined : await createServer({ root, server: { host: '127.0.0.1' } });
if (preview) { await preview.listen(); preview.printUrls(); }
let stopping;
const stop = () => stopping ??= (async () => {
  closed = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  await cycle;
  await preview?.close();
  process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('disconnect', stop);
})();
process.on('SIGINT', stop); process.on('SIGTERM', stop);
if (process.connected) process.on('disconnect', stop);
schedule();
