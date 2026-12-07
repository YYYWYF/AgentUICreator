import { createContext, useContext } from 'react';
import type { ConversationToolCallComponent, ConversationToolCallProps, ConversationToolkitEntry } from '../plugin-api/conversation.js';
import { createInterruptToolRenderer } from './interrupt-tool-renderer.js';

interface PresentRenderers {
  Surface: ConversationToolCallComponent;
  Host: ConversationToolCallComponent;
}

const registrations = new WeakMap<ConversationToolkitEntry, PresentRenderers>();
const interruptHosts = new WeakMap<ConversationToolCallComponent, ConversationToolCallComponent>();
export const ComposedPresentContext = createContext<PresentRenderers | undefined>(undefined);

function ComposedPresent(props: ConversationToolCallProps) {
  const renderers = useContext(ComposedPresentContext);
  if (!renderers) return null;
  const Render = props.toolCallId.startsWith('a2ui:') ? renderers.Surface : renderers.Host;
  return <Render {...props} />;
}

export function composePresentEntry(entry: ConversationToolkitEntry, renderers: PresentRenderers): ConversationToolkitEntry {
  const composed = { ...entry, render: ComposedPresent };
  if (entry.type === 'human' && (entry.interaction?.type === 'interrupt' || entry.interaction?.type === 'command')) {
    const Host = renderers.Host;
    let interruptHost = interruptHosts.get(Host);
    if (interruptHost === undefined) {
      interruptHost = createInterruptToolRenderer(Host);
      interruptHosts.set(Host, interruptHost);
    }
    renderers = { ...renderers, Host: interruptHost };
  }
  registrations.set(composed, renderers);
  return composed;
}

export function readPresentRenderers(entry: ConversationToolkitEntry | undefined): PresentRenderers | undefined {
  return entry === undefined ? undefined : registrations.get(entry);
}
