import { CanonicalA2ui, type A2uiPluginProps } from './adapters/a2ui';
import '@za38.03/agent-ui-plugins/generative-ui.css';
import './presentation.css';
import './style.css';
export function A2uiPlugin(props: A2uiPluginProps) {
  return <CanonicalA2ui {...props} />;
}

export { CanonicalA2ui, type A2uiPluginProps };
export { a2uiSchema, defineA2uiComponent } from './adapters/renderer';
export type { A2uiStandardProps } from './adapters/standard';
export type { A2uiComponent, A2uiComponents, A2uiComponentContext } from './adapters/renderer';
