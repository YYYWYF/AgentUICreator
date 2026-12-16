import { parseUIPluginManifest, type UIPluginDefinition } from '@za38.03/agent-ui-plugins/contracts';
import { A2uiPlugin } from './index';
import manifest from './manifest.json';
export default {
  manifest: parseUIPluginManifest(manifest),
  toolkit: { 'artifact:present:a2ui': { type: 'backend', display: 'standalone', render: A2uiPlugin } },
  Component: () => null,
} satisfies UIPluginDefinition;
