import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { publishHost, sourceDigest } from '../packages/plugins/resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/publish-host.mjs';

async function fixture(run) {
  const host = await mkdtemp(path.join(tmpdir(), 'bridge watch 中文 '));
  const producer = path.join(host, 'agent-ui');
  try {
    for (const folder of ['.agent-ui', 'agent-ui/.agent-ui', 'agent-ui/src', 'agent-ui/dist/agent-ui-web-component']) await mkdir(path.join(host, folder), { recursive: true });
    await writeFile(path.join(host, '.agent-ui/producer.json'), JSON.stringify({ schemaVersion: 1, producerRoot: 'agent-ui' }));
    await writeFile(path.join(producer, '.agent-ui/consumer.json'), JSON.stringify({ schemaVersion: 1, hostRelativePath: '..' }));
    await writeFile(path.join(producer, 'src/plugin.ts'), 'export const label = "first";');
    await writeFile(path.join(producer, 'dist/agent-ui-web-component/agent-ui.js'), 'compiled first');
    await run({ host, producer, target: path.join(host, 'public/agent-ui.js') });
  } finally { await rm(host, { recursive: true, force: true }); }
}
test('publishes successive builds with matching provenance and preserves Host code', () => fixture(async ({ host, producer, target }) => {
  assert.equal(await sourceDigest(producer + path.sep), await sourceDigest(producer));
  await writeFile(path.join(host, 'package.json'), '{"dependencies":{"react":"16.14.0"},"engines":{"node":"16"}}');
  const manifest = await readFile(path.join(host, 'package.json'));
  assert.equal((await publishHost(producer, await sourceDigest(producer))).status, 'passed');
  assert.equal(await readFile(target, 'utf8'), 'compiled first');
  await writeFile(path.join(producer, 'src/plugin.ts'), 'export const label = "second";');
  await writeFile(path.join(producer, 'dist/agent-ui-web-component/agent-ui.js'), 'compiled second');
  const expected = await sourceDigest(producer);
  assert.equal((await publishHost(producer, expected)).status, 'passed');
  assert.equal(await readFile(target, 'utf8'), 'compiled second');
  const receipt = JSON.parse(await readFile(path.join(producer, '.agent-ui/published-build.json')));
  assert.equal(receipt.sourceDigest, expected);
  assert.deepEqual(await readFile(path.join(host, 'package.json')), manifest);
}));
test('does not publish an outdated build or replace a manually edited Host asset', () => fixture(async ({ producer, target }) => {
  await publishHost(producer, await sourceDigest(producer));
  const before = await sourceDigest(producer);
  await writeFile(path.join(producer, 'src/plugin.ts'), 'new unsaved build revision');
  await writeFile(path.join(producer, 'dist/agent-ui-web-component/agent-ui.js'), 'outdated output');
  assert.equal((await publishHost(producer, before)).status, 'stale');
  assert.equal(await readFile(target, 'utf8'), 'compiled first');
  await writeFile(target, 'manual Host edit');
  await assert.rejects(publishHost(producer, await sourceDigest(producer)), /ASSET_CONFLICT/);
  assert.equal(await readFile(target, 'utf8'), 'manual Host edit');
}));
test('fails without mutation on concurrent or interrupted publication', () => fixture(async ({ host, producer, target }) => {
  await writeFile(path.join(host, '.agent-ui/compatibility-publish.lock'), '{"pid":1}');
  await assert.rejects(publishHost(producer, await sourceDigest(producer)), /PUBLISH_BUSY/);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
}));
test('rejects Windows absolute paths and escaped binding targets on every platform', () => fixture(async ({ host, producer }) => {
  for (const producerRoot of ['C:/outside', 'C:\\outside', '../outside', '\\\\server\\share']) {
    await writeFile(path.join(host, '.agent-ui/producer.json'), JSON.stringify({ schemaVersion: 1, producerRoot }));
    await assert.rejects(publishHost(producer, await sourceDigest(producer)), /PATH_INVALID/);
  }
}));
test('rejects symlinked publication directories', () => fixture(async ({ host, producer }) => {
  await symlink(producer, path.join(host, 'public'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(publishHost(producer, await sourceDigest(producer)), /PATH_INVALID/);
}));
