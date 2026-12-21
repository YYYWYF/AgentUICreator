import { parseUIPluginManifest, type UIPluginDefinition } from '../../framework/contracts/ui-plugin';
import { A2uiPlugin } from './index';
import manifest from './manifest.json';
export const a2uiPlugin: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
  toolkit: { 'artifact:present:a2ui': { type: 'backend', display: 'standalone', render: A2uiPlugin } },
  Component: () => null,
};
export { CanonicalA2ui } from './adapters/a2ui';
export type { A2uiPluginProps } from './adapters/a2ui';
export { a2uiSchema, defineA2uiComponent } from './adapters/renderer';
export type { A2uiStandardProps } from './adapters/standard';
export type { A2uiComponent, A2uiComponents, A2uiComponentContext } from './adapters/renderer';
export default a2uiPlugin;
