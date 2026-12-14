import { test, expect } from '@playwright/test';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { planIntegrationRecipe, applyIntegrationRecipe } from '@za38.03/agent-ui-creator/project/dev';
import { createMockAgentVitePlugin } from '@za38.03/agent-ui-creator/mock-agent';

test('React 16 mounts a local React 19 bundle and retains Host state across config changes and unmount', async ({ page }) => {
  test.setTimeout(90_000);
  const root = await mkdtemp(path.join(tmpdir(), 'react16 Host 中文 '));
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    await mkdir(path.join(root, 'src'));
    await mkdir(path.join(root, 'public'));
    const manifest = JSON.stringify({ dependencies: { react: '16.14.0', 'react-dom': '16.14.0' }, engines: { node: '16' } });
    await writeFile(path.join(root, 'package.json'), manifest);
    await copyFile(fileURLToPath(new URL('../../../examples/web-component-vue3/public/agent-ui.js', import.meta.url)), path.join(root, 'public/agent-ui.js'));
    await writeFile(path.join(root, 'src/App.jsx'), `import React from 'react';
export default class App extends React.Component {
  constructor(props) { super(props); this.state = { count: 0 }; }
  render() { return <main><output data-testid="legacy-version">{React.version}</output><button onClick={() => this.setState({ count: this.state.count + 1 })}>Host count {this.state.count}</button></main>; }
}`);
    const plan = await planIntegrationRecipe(root, { targetFile: 'src/App.jsx', endpoint: '/agent?speed=0.05' });
    if (plan.status !== 'planned') throw new Error(plan.status);
    expect((await applyIntegrationRecipe(root, plan.integrationRecipe)).status).toBe('passed');
    expect(await readFile(path.join(root, 'package.json'), 'utf8')).toBe(manifest);
    await writeFile(path.join(root, 'src/main.jsx'), `import React from 'react'; import ReactDOM from 'react-dom'; import App from './App.jsx'; ReactDOM.render(<App />, document.getElementById('root')); window.unmountLegacyHost = () => ReactDOM.unmountComponentAtNode(document.getElementById('root'));`);
    await build({ configFile: false, root, resolve: { alias: {
      react: fileURLToPath(new URL('../node_modules/react16/index.js', import.meta.url)),
      'react-dom': fileURLToPath(new URL('../node_modules/react-dom16/index.js', import.meta.url)),
    } }, define: { 'process.env.NODE_ENV': '"production"' }, build: {
      outDir: 'public', emptyOutDir: false,
      lib: { entry: path.join(root, 'src/main.jsx'), name: 'LegacyHost', formats: ['iife'], fileName: () => 'host.js' },
    }, logLevel: 'error' });
    await writeFile(path.join(root, 'index.html'), '<div id="root"></div><script src="/host.js"></script>');
    server = await createServer({ configFile: false, root, plugins: [createMockAgentVitePlugin({ endpoint: '/agent', defaultScenarioId: 'reasoning-tool-success' })], server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
    await server.listen();
    const origin = server.resolvedUrls?.local[0];
    if (!origin) throw new Error('Missing legacy Host URL');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await expect(page.getByTestId('legacy-version')).toHaveText('16.14.0');
    await page.getByRole('button', { name: 'Host count 0', exact: true }).click();
    const ui = page.locator('agent-ui');
    await expect(ui.getByRole('textbox')).toBeVisible();
    await ui.getByRole('textbox').fill('React 16 Host');
    await ui.getByRole('button', { name: '发送消息', exact: true }).click();
    await expect(ui.locator('.aui-md').last()).toContainText('检查完成');
    await ui.getByRole('textbox').fill('keep this draft');
    await ui.evaluate(element => {
      const bridge = element as HTMLElement & { config: { endpoint?: string; theme?: string; locale?: string } };
      bridge.config = { ...bridge.config, theme: 'dark', locale: 'en-US' };
    });
    await expect(ui.locator('[data-agent-ui-root]')).toHaveAttribute('data-theme', 'dark');
    await expect(ui.getByRole('textbox')).toHaveText('keep this draft');
    await expect(page.getByRole('button', { name: 'Host count 1', exact: true })).toBeVisible();
    await page.evaluate(() => {
      const host = window as Window & { unmountLegacyHost?: () => void };
      host.unmountLegacyHost?.();
    });
    await expect(ui).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await server?.close(); await rm(root, { recursive: true, force: true }); }
});
