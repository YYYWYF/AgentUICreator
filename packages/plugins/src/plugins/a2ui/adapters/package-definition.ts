import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { A2uiPlugin } from './index';
import manifest from './manifest.json';
export const a2uiPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  toolkit: { present: { type: 'backend', display: 'standalone', render: A2uiPlugin } },
  Component: () => null,
};
export { CanonicalA2ui } from './adapters/a2ui';
export type { A2uiPluginProps } from './adapters/a2ui';
export { a2uiSchema, defineA2uiComponent } from '@za38.03/agent-ui-plugins/generative-ui';
export type { A2uiComponent, A2uiComponents, A2uiComponentContext } from '@za38.03/agent-ui-plugins/generative-ui';
export default a2uiPlugin;
