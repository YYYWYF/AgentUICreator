import { mkdir, readdir, realpath, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../', import.meta.url));
/** Test-only dependency preparation. Production initialization uses its normal
 * package manager; this fixture never downloads or changes an example's deps. */
export async function linkCompatibilityFixtureDependencies(root) {
  const targets = new Map();
  for (const owner of ['plugins', 'creator', 'runtime', 'renderer', 'core']) {
    const modules = path.join(repository, 'packages', owner, 'node_modules');
    for (const name of await readdir(modules)) {
      if (name.startsWith('.')) continue;
      if (name.startsWith('@')) {
        for (const child of await readdir(path.join(modules, name))) targets.set(`${name}/${child}`, path.join(modules, name, child));
      } else targets.set(name, path.join(modules, name));
    }
    targets.set(`@za38.03/agent-ui-${owner}`, path.join(repository, 'packages', owner));
  }
  for (const [name, source] of targets) {
    const target = path.join(root, 'node_modules', ...name.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    const resolved = await realpath(source).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    if (resolved) await symlink(resolved, target, process.platform === 'win32' ? 'junction' : 'dir');
  }
}
