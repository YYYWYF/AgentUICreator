import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
async function optional(file) {
  try { return await readFile(file); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function safePath(root, logical) {
  root = path.resolve(root);
  if (!logical || logical.includes('\\') || logical.includes(':') || logical.startsWith('/') || logical.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('AGENT_UI_COMPATIBILITY_PATH_INVALID');
  const target = path.join(root, ...logical.split('/'));
  for (let current = target; current !== root; current = path.dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) throw new Error('AGENT_UI_COMPATIBILITY_PATH_INVALID'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return target;
}
export async function sourceDigest(root) {
  root = path.resolve(root);
  const entries = [];
  async function walk(logical) {
    const file = await safePath(root, logical);
    const info = await lstat(file);
    if (info.isDirectory()) {
      for (const name of (await readdir(file)).sort()) await walk(path.posix.join(logical, name));
    } else if (info.isFile()) entries.push([logical, digest(await readFile(file))]);
  }
  await walk('src');
  for (const name of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'npm-shrinkwrap.json', 'tsconfig.json', 'vite.config.ts', 'scripts/build.mjs', ...(await readdir(root)).filter(name => /^\.env(?:\.|$)/u.test(name)).sort()]) {
    const bytes = await optional(await safePath(root, name));
    if (bytes !== undefined) entries.push([name, digest(bytes)]);
  }
  return digest(JSON.stringify(entries));
}
async function atomicWrite(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, 'wx');
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    await rename(temporary, file);
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

/** Used by both local build and watch; no Creator dependency is required. */
export async function publishHost(root, expectedDigest) {
  root = await realpath(root);
  const linkBytes = await optional(await safePath(root, '.agent-ui/consumer.json'));
  if (!linkBytes) return { status: 'unbound' };
  const link = JSON.parse(linkBytes.toString());
  if (link.schemaVersion !== 1 || typeof link.hostRelativePath !== 'string') throw new Error('AGENT_UI_COMPATIBILITY_BINDING_INVALID');
  const hostRoot = await realpath(path.resolve(root, link.hostRelativePath));
  const bindingFile = await safePath(hostRoot, '.agent-ui/producer.json');
  const bindingBytes = await readFile(bindingFile);
  const binding = JSON.parse(bindingBytes.toString());
  if (binding.schemaVersion !== 1 || typeof binding.producerRoot !== 'string' || await realpath(await safePath(hostRoot, binding.producerRoot)) !== root) throw new Error('AGENT_UI_COMPATIBILITY_BINDING_INVALID');
  const lockFile = await safePath(hostRoot, '.agent-ui/compatibility-publish.lock');
  // Exclusive creation makes concurrent builders fail without overwriting each
  // other. A crashed process leaves an explicit, inspectable recovery condition.
  const lock = await open(lockFile, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('AGENT_UI_COMPATIBILITY_PUBLISH_BUSY');
    throw error;
  });
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid }));
    if (await sourceDigest(root) !== expectedDigest) return { status: 'stale' };
    if (!(await readFile(bindingFile)).equals(bindingBytes)) throw new Error('AGENT_UI_COMPATIBILITY_BINDING_INVALID');
    const bytes = await readFile(await safePath(root, 'dist/agent-ui-web-component/agent-ui.js'));
    if (!bytes.length) throw new Error('AGENT_UI_COMPATIBILITY_BUILD_EMPTY');
    const target = await safePath(hostRoot, 'public/agent-ui.js');
    const existing = await optional(target);
    if (existing !== undefined && digest(existing) !== binding.publishedHash) throw new Error('AGENT_UI_COMPATIBILITY_ASSET_CONFLICT');
    const bundleHash = digest(bytes);
    // Check again immediately before publishing: a file edit during a build
    // must wait for the next successful cycle rather than publish stale output.
    if (await sourceDigest(root) !== expectedDigest) return { status: 'stale' };
    const current = await optional(target);
    if (existing === undefined ? current !== undefined : current === undefined || !current.equals(existing)) throw new Error('AGENT_UI_COMPATIBILITY_ASSET_CONFLICT');
    if (!(await readFile(bindingFile)).equals(bindingBytes)) throw new Error('AGENT_UI_COMPATIBILITY_BINDING_INVALID');
    await atomicWrite(target, bytes);
    await atomicWrite(bindingFile, JSON.stringify({ ...binding, publishedHash: bundleHash }, null, 2));
    await atomicWrite(await safePath(root, '.agent-ui/published-build.json'), JSON.stringify({ sourceDigest: expectedDigest, bundleHash }, null, 2));
    return { status: 'passed', bundleHash, target: 'public/agent-ui.js' };
  } finally { await lock.close(); await unlink(lockFile); }
}
