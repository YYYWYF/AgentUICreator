/** Opt-in Generative UI API. Upstream implementation and styling stay inside this package. */
import { JSONGenerativeUI, createActionRegistry, type ActionRegistry, type GenerativeUILibrary } from "@assistant-ui/generative-ui/react";
import { styledGenerativeUILibrary as styledLibrary } from "./internal/vendor-generated/assistant-ui/generative-ui/styled-generative-ui.js";
export type { GenerativeUILibrary, ActionRegistry };
export interface AgentUIGenerativeUIOptions {
  /** Entries extend or explicitly override the default vocabulary. */
  components?: GenerativeUILibrary;
  actions?: ActionRegistry;
}
export function createAgentUIGenerativeUI(options: AgentUIGenerativeUIOptions = {}) {
  return new JSONGenerativeUI({ library: { ...styledGenerativeUILibrary, ...options.components },
    ...(options.actions === undefined ? {} : { actions: options.actions }) });
}
export function createAgentUIGenerativeActions(handlers: Parameters<typeof createActionRegistry>[0]) {
  return createActionRegistry(handlers);
}

// Shared upstream primitives used by npm and project-owned presentation adapters.
export const styledGenerativeUILibrary: GenerativeUILibrary = styledLibrary;
export { JSONGenerativeUI, createActionRegistry };
export { renderGenerativeUI } from '@assistant-ui/generative-ui/react';
export { applyA2uiOperations, convertSurfaceToUISpec } from '@assistant-ui/generative-ui/a2ui';
export { z } from 'zod';
