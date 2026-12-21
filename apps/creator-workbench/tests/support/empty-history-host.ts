import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createServer, type ViteDevServer } from 'vite';
import { initializeAgentUIProject } from '@za38.03/agent-ui-creator/bootstrap';
import { createAgentUIInitializationHost } from '@za38.03/agent-ui-creator/project/dev';

const repository = fileURLToPath(new URL('../../../../', import.meta.url));

/** Exercise the generated frontend independently of the Creator UI. */
export async function createEmptyHistoryHost(options: { prepareHost?: (root: string) => Promise<void> } = {}) {
  const root = realpathSync(await mkdtemp(path.join(tmpdir(), 'agent-ui-empty-history-')));
  let server: ViteDevServer | undefined;
  const pending = new Set<ServerResponse>();
  let runs = 0;
  let finishRun: (() => void) | undefined;
  const close = async () => {
    for (const response of pending) response.destroy();
    await server?.close();
    await rm(root, { recursive: true, force: true });
  };
  try {
    const template = JSON.parse(await readFile(path.join(repository, 'packages/creator/operator/tests/fixtures/project/package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const devDependencies = Object.fromEntries(['tailwindcss', 'tw-animate-css', '@tailwindcss/vite'].map(name => [name, template.devDependencies[name]]));
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'empty-history-host', private: true, type: 'module', dependencies: template.dependencies, devDependencies }));
    for (const name of Object.keys({ ...template.dependencies, ...devDependencies })) {
      const candidates = [
        ...(name.startsWith('@za38.03/agent-ui-') ? [path.join(repository, 'packages', name.slice('@za38.03/agent-ui-'.length))] : []),
        ...['runtime', 'plugins', 'creator', 'core', 'renderer'].map(owner => path.join(repository, 'packages', owner, 'node_modules', name)),
      ];
      const source = candidates.find(existsSync);
      if (!source) throw new Error(`Missing frontend test dependency: ${name}`);
      const destination = path.join(root, 'node_modules', name);
      await mkdir(path.dirname(destination), { recursive: true });
      await symlink(source, destination, process.platform === 'win32' ? 'junction' : 'dir');
    }
    await mkdir(path.join(root, 'src'), { recursive: true });
    await initializeAgentUIProject({ projectRoot: root, mode: 'platform', sourceRoot: 'src/agent-ui' }, createAgentUIInitializationHost());
    await writeFile(path.join(root, 'index.html'), '<div id="root"></div><script type="module" src="/src/main.tsx"></script>');
    await writeFile(path.join(root, 'src/host.css'), 'html,body,#root { margin:0; width:100%; height:100%; } #root { height:100dvh; }');
    await writeFile(path.join(root, 'src/main.tsx'), `
import { createRoot } from 'react-dom/client';
import { Agent } from './agent-ui';
import { createConversationDataSource } from './agent-ui/services/conversations';
import './host.css';
const history = createConversationDataSource({ endpoint: '/history' });
createRoot(document.getElementById('root')!).render(<Agent endpoint='/agent' conversationDataSource={history} />);
`);
    await options.prepareHost?.(root);
    server = await createServer({
      configFile: false, root,
      resolve: { dedupe: ['react', 'react-dom'] },
      optimizeDeps: {
        noDiscovery: true,
        exclude: ['@za38.03/agent-ui-plugins', '@za38.03/agent-ui-runtime', '@za38.03/agent-ui-core', '@za38.03/agent-ui-renderer'],
        include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
          '@za38.03/agent-ui-runtime > @assistant-ui/react', '@za38.03/agent-ui-runtime > @assistant-ui/core',
          '@za38.03/agent-ui-runtime > core-js-pure/stable/array/virtual/find-last.js',
          '@za38.03/agent-ui-runtime > core-js-pure/stable/array/virtual/find-last-index.js',
          '@za38.03/agent-ui-runtime > core-js-pure/stable/structured-clone.js',
          '@za38.03/agent-ui-plugins > @assistant-ui/store', '@za38.03/agent-ui-runtime > @assistant-ui/react-ag-ui',
          '@za38.03/agent-ui-runtime > @assistant-ui/react-langgraph',
          '@za38.03/agent-ui-runtime > @assistant-ui/react > @assistant-ui/tap/react-shim',
          '@za38.03/agent-ui-plugins > @assistant-ui/react-markdown', '@za38.03/agent-ui-plugins > assistant-stream', '@za38.03/agent-ui-plugins > assistant-stream/utils',
          '@za38.03/agent-ui-plugins > react-markdown', '@za38.03/agent-ui-plugins > fast-deep-equal/es6/index.js',
          '@base-ui/react/avatar', '@base-ui/react/button', '@base-ui/react/collapsible', '@base-ui/react/dialog', '@base-ui/react/input',
          '@base-ui/react/merge-props', '@base-ui/react/popover', '@base-ui/react/separator', '@base-ui/react/tooltip', '@base-ui/react/use-render',
          'lexical', '@lexical/react/LexicalComposerContext', '@lexical/react/LexicalContentEditable', '@lexical/react/LexicalExtensionComposer',
          '@lexical/history', '@lexical/plain-text', '@lexical/utils', 'lucide-react', 'zod', 'zustand'],
      },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [root, repository] } },
      plugins: [react(), tailwindcss(), {
        name: 'empty-history-agent-response',
        configureServer(vite) {
          vite.middlewares.use('/agent', (request, response) => {
            let body = '';
            request.setEncoding('utf8');
            request.on('data', (chunk: string) => { body += chunk; });
            request.on('end', () => {
              const input = JSON.parse(body) as { threadId: string; runId: string };
              const messageId = `reply-${input.runId}`;
              const event = (value: object) => response.write(`data: ${JSON.stringify(value)}\n\n`);
              runs++;
              response.writeHead(200, { 'Content-Type': 'text/event-stream' });
              event({ type: 'RUN_STARTED', threadId: input.threadId, runId: input.runId });
              event({ type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' });
              event({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: 'wire:first' });
              pending.add(response);
              response.once('close', () => pending.delete(response));
              finishRun = () => {
                event({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: ' wire:finished' });
                event({ type: 'TEXT_MESSAGE_END', messageId });
                event({ type: 'RUN_FINISHED', threadId: input.threadId, runId: input.runId });
                response.end();
              };
            });
          });
        },
      }],
    });
    await server.listen();
    return { hostOrigin: server.resolvedUrls!.local[0]!, runCount: () => runs, pendingCount: () => pending.size, finishRun: () => finishRun?.(), close };
  } catch (error) {
    await close();
    throw error;
  }
}
