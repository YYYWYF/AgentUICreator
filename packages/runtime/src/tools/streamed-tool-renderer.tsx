import type { ComponentType } from 'react';
import type { Toolkit } from '@assistant-ui/react';
import type { ConversationToolCallProps } from '../plugin-api/conversation.js';
import { useStreamedToolResult } from '../plugin-api/tool-results.js';

type ToolRenderer = ComponentType<ConversationToolCallProps>;
const renderers = new WeakMap<ToolRenderer, ToolRenderer>();

function getStreamedToolRenderer(Render: ToolRenderer): ToolRenderer {
  let Wrapped = renderers.get(Render);
  if (Wrapped === undefined) {
    Wrapped = function StreamedToolRenderer(props: ConversationToolCallProps) {
      return <Render {...useStreamedToolResult(props)} />;
    };
    renderers.set(Render, Wrapped);
  }
  return Wrapped;
}

/** Decorate presentation only; preserve tool schemas, executors and interaction callbacks. */
export function withStreamedToolResults(toolkit: Toolkit): Toolkit {
  return Object.fromEntries(Object.entries(toolkit).map(([name, entry]) => [name, entry.render
    ? { ...entry, render: getStreamedToolRenderer(entry.render as unknown as ToolRenderer) }
    : entry])) as Toolkit;
}
