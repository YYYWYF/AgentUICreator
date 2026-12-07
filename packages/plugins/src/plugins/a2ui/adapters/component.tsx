import { CanonicalA2ui, type A2uiPluginProps } from './adapters/a2ui';
import './style.css';
export function A2uiPlugin(props: A2uiPluginProps) {
  return <CanonicalA2ui {...props} />;
}

export { CanonicalA2ui, type A2uiPluginProps };
export { a2uiSchema, defineA2uiComponent } from '@za38.03/agent-ui-plugins/generative-ui';
export type { A2uiComponent, A2uiComponents, A2uiComponentContext } from '@za38.03/agent-ui-plugins/generative-ui';
