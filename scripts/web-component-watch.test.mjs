import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

test('one local dev process rebuilds Plugin and bridge edits, retains successful output on errors, and closes over IPC', { timeout: 300_000 }, async () => {
  const host = await mkdtemp(path.join(tmpdir(), 'local Agent UI watch 中文 '));
  const root = path.join(host, 'agent-ui');
  const template = fileURLToPath(new URL('../examples/web-component-vue3/agent-ui/', import.meta.url));
  let child;
  let output = '';
  const waitFor = async (predicate, label) => {
    const deadline = Date.now() + 90_000;
    while (!await predicate()) {
      if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error(`${label}: child exited\n${output}`);
      if (Date.now() > deadline) throw new Error(`${label}\n${output}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  };
  try {
    await cp(template, root, { recursive: true, filter: source => !['node_modules', '.git', 'dist'].includes(path.relative(template, source).split(path.sep)[0]) });
    await symlink(path.join(template, 'node_modules'), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    await mkdir(path.join(host, '.agent-ui'));
    await writeFile(path.join(host, '.agent-ui/producer.json'), JSON.stringify({ schemaVersion: 1, producerRoot: 'agent-ui' }));
    const target = path.join(host, 'public/agent-ui.js');
    const readTarget = () => readFile(target, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    child = spawn(process.execPath, [path.join(root, 'src/agent-ui/integrations/web-component-bridge/dev.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, NODE_ENV: 'production' } });
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.stderr.on('data', chunk => { output += chunk.toString(); });
    await waitFor(async () => (await readTarget()).length > 1000, 'initial publication');
    const previewUrl = output.match(/http:\/\/127\.0\.0\.1:\d+\//u)?.[0];
    assert(previewUrl, 'The dev command must also start an independent preview');
    assert.equal((await fetch(previewUrl)).status, 200);
    const localPlugin = path.join(root, 'src/agent-ui/plugins/conversation-surface/source/index.tsx');
    const pluginBefore = await readFile(localPlugin, 'utf8');
    await writeFile(localPlugin, `${pluginBefore}\nObject.defineProperty(globalThis, '__LOCAL_PLUGIN_WATCH__', {value:'plugin-edit', configurable:true});\n`);
    await waitFor(async () => (await readTarget()).includes('__LOCAL_PLUGIN_WATCH__'), 'local Plugin update');
    const bridge = path.join(root, 'src/agent-ui/integrations/web-component-bridge/host.ts');
    const bridgeBefore = await readFile(bridge, 'utf8');
    await writeFile(bridge, `${bridgeBefore}\nObject.defineProperty(globalThis, '__LOCAL_BRIDGE_WATCH__', {value:'bridge-edit', configurable:true});\n`);
    await waitFor(async () => (await readTarget()).includes('__LOCAL_BRIDGE_WATCH__'), 'local bridge update');
    const successful = await readTarget();
    output = '';
    await writeFile(bridge, 'export const broken = ;');
    await waitFor(() => output.includes('AGENT_UI_BUILD_FAILED'), 'build failure');
    assert.equal(await readTarget(), successful);
    await writeFile(bridge, `${bridgeBefore}\nObject.defineProperty(globalThis, '__LOCAL_BRIDGE_RECOVERED__', {value:true, configurable:true});\n`);
    await waitFor(async () => (await readTarget()).includes('__LOCAL_BRIDGE_RECOVERED__'), 'recovery after error');
    const binding = JSON.parse(await readFile(path.join(host, '.agent-ui/producer.json'), 'utf8'));
    assert.equal(binding.publishedHash, createHash('sha256').update(await readTarget()).digest('hex'));
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.disconnect();
      const timer = setTimeout(() => child.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    }
    await rm(host, { recursive: true, force: true });
  }
});
