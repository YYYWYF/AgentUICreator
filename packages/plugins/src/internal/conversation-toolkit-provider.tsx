import { AuiConfig, AuiProvider, Tools, useAui, useAuiState } from "@assistant-ui/react";
import { useEffect, useMemo, type ComponentType, type ReactNode } from "react";
import { useStreamedToolResult } from '@za38.03/agent-ui-runtime/plugin-api';
import type { ConversationToolkit, ConversationToolCallProps } from "../public.js";

/** Product renderers receive the same native message location and streamed output. */
export function withConversationToolContext(Render: ComponentType<ConversationToolCallProps>) {
  return function ConversationToolRenderer(props: ConversationToolCallProps) {
    return <Render {...useStreamedToolResult(props)} />;
  };
}

type ToolUIs = ReturnType<ReturnType<typeof useAui>["tools"]["getState"]>["toolUIs"];

function InheritedRenderers({ inherited, toolkit }: { inherited: ToolUIs; toolkit: ConversationToolkit }) {
  const aui = useAui();
  useEffect(() => {
    const unsubscribes: (() => void)[] = [];
    // A fresh Tools scope replaces its parent's presentation registry. Preserve
    // installed Plugin/Frontend Tool renderers without re-registering permissions.
    for (const [name, registrations] of Object.entries(inherited)) {
      if (Object.hasOwn(toolkit, name)) continue;
      for (const registration of registrations) {
        unsubscribes.push(aui.tools.setToolUI(name, registration.render, {
          standalone: registration.standalone,
        }));
      }
    }
    return () => { unsubscribes.forEach(unsubscribe => unsubscribe()); };
  }, [aui, inherited, toolkit]);
  return null;
}

export function InternalConversationToolkitProvider({ toolkit, children }: {
  toolkit: ConversationToolkit;
  children: ReactNode;
}) {
  const aui = useAui();
  const inherited = useAuiState(state => state.tools.toolUIs);
  // The public render-only Toolkit is normalized through defineToolkit at the facade.
  const config = useMemo(() => {
    const resolved = Object.fromEntries(Object.entries(toolkit).map(([name, entry]) => [name,
      entry.render ? { ...entry, render: withConversationToolContext(entry.render) } : entry,
    ]));
    return AuiConfig({ tools: Tools({ toolkit: resolved as never }) });
  }, [toolkit]);
  return <AuiProvider extends={aui} config={config}>
    <InheritedRenderers inherited={inherited} toolkit={toolkit} />
    {children}
  </AuiProvider>;
}
