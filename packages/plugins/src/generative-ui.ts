/** Opt-in Generative UI API. Upstream implementation and styling stay inside this package. */
import { JSONGenerativeUI, createActionRegistry, type ActionRegistry, type GenerativeUILibrary } from "@assistant-ui/generative-ui/react";
import { styledGenerativeUILibrary as styledLibrary } from "./internal/vendor-generated/assistant-ui/generative-ui/styled-generative-ui.js";
import { useA2uiBinding } from "./internal/generative-ui-binding.js";
import { createElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { formatPresentationMessage, useLocale } from "./locale.js";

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
// Keep the Markdown dependencies in npm for both packaged and project-owned A2UI.
type MarkdownProps = { value?: string; children?: ReactNode };
function A2uiMarkdown({ value, children }: MarkdownProps) {
  const messages = useLocale("a2ui");
  return createElement("div", { "data-aui": "markdown" },
    createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm],
      remarkRehypeOptions: {
        footnoteLabel: messages.footnotes,
        footnoteBackLabel: (index, occurrence) => formatPresentationMessage(messages.backToReference, {
          reference: occurrence > 1 ? `${index + 1}-${occurrence}` : index + 1,
        }),
      },
    }, value ?? ""),
    children,
  );
}

export const a2uiMarkdown: GenerativeUILibrary["Markdown"] = {
  ...styledLibrary.Markdown!,
  render: (props: MarkdownProps) => createElement(A2uiMarkdown, props),
};

export { JSONGenerativeUI, createActionRegistry };
export { renderGenerativeUI } from '@assistant-ui/generative-ui/react';

// Never expose a private dependency import to a project-owned renderer.
export const useA2uiField: (name: string | undefined) => ((value: unknown) => void) | undefined = useA2uiBinding;
export { applyA2uiOperations, convertSurfaceToUISpec, surfaceToOperations } from '@assistant-ui/generative-ui/a2ui';
export { z } from 'zod';
