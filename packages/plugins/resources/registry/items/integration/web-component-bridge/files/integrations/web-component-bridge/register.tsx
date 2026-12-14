import { createAgentUIElement } from './host';
import { AgentUICompatibilityRoot } from '../../application/AgentUICompatibilityRoot';
import './styles.css';

// Rebuild after editing AppUIModel or canonical React Plugins.
const Element = createAgentUIElement({
  Root: AgentUICompatibilityRoot,
  styles: '',
  pluginStyles: '__AGENT_UI_BUNDLED_PLUGIN_CSS__',
});
if (!customElements.get('agent-ui')) {
  customElements.define('agent-ui', Element);
}

export type { AgentUIConfig } from "./config";
export type { AgentUIEventDetails } from "./events";
export type AgentUIElement = InstanceType<typeof Element>;
declare global { interface HTMLElementTagNameMap { "agent-ui": AgentUIElement } }
