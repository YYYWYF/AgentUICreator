import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareHostPackages } from './prepare-host-packages.mjs';
import { execPnpm } from './pnpm-process.mjs';
import { linkCompatibilityFixtureDependencies } from './compatibility-fixture.mjs';

prepareHostPackages({ withMock: true });
const { planCompatibilityProject, initializeCompatibilityProject, buildCompatibilityProject } = await import('../packages/creator/dist/operator/dist/runtime/operator-runtime.mjs');
const root = fileURLToPath(new URL('../examples/web-component-vue3/', import.meta.url));
// Only disposable acceptance output is regenerated, never a maintained Host.
await rm(path.join(root, 'agent-ui'), { recursive: true, force: true });
await rm(path.join(root, '.agent-ui'), { recursive: true, force: true });
await rm(path.join(root, 'public/agent-ui.js'), { force: true });
const input = { projectRoot: root, sourceRoot: 'agent-ui', mode: 'embedded' };
const plan = await planCompatibilityProject(input);
await initializeCompatibilityProject({ ...input, planId: plan.compatibilityPlan.id }, async directory => { await linkCompatibilityFixtureDependencies(directory); return ''; });
await buildCompatibilityProject(path.join(root, 'agent-ui'), async (cwd, manager, args) => {
  const result = await execPnpm(args, { cwd });
  return result.stdout;
});
const bundle = await readFile(path.join(root, 'public/agent-ui.js'), 'utf8');
if (bundle.includes('__AGENT_UI_BUNDLED_PLUGIN_CSS__') || bundle.includes('agent-ui-creator')) throw new Error('Invalid standalone producer output');
console.log('Local Plugin and bridge producer built and published to the Vue acceptance Host.');
