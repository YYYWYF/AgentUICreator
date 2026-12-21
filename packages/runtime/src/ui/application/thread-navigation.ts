import { useEffect, useState } from "react";
import type { ConversationRuntimeProviderProps } from "../../ConversationRuntimeProvider.js";

export interface AgentThreadOptions {
  /** Open a persisted conversation once, when no navigation mode is selected. */
  initialThreadId?: string | undefined;
  /** Keep the current persisted conversation in the threadId query parameter. */
  syncThreadToUrl?: boolean | undefined;
  /** Host-controlled conversation. undefined selects a draft. */
  threadId?: string | undefined;
  /** UI changes only. The Host feeds the selected ID back through threadId. */
  onThreadIdChange?: ((threadId: string | undefined) => void) | undefined;
}

function readThreadId() {
  if (typeof window === "undefined") return undefined;
  return new URL(window.location.href).searchParams.get("threadId")?.trim() || undefined;
}

function writeThreadId(id: string | undefined, replace: boolean) {
  const url = new URL(window.location.href);
  if (id === undefined) url.searchParams.delete("threadId");
  else url.searchParams.set("threadId", id);
  if (url.href === window.location.href) return;
  const history = window.history;
  if (replace) history.replaceState(history.state, "", url);
  else history.pushState(history.state, "", url);
}

export function useThreadNavigation(
  { initialThreadId, syncThreadToUrl, threadId, onThreadIdChange }: AgentThreadOptions,
  epoch: number,
) {
  const controlled = threadId !== undefined || onThreadIdChange !== undefined;
  const useUrl = !controlled && syncThreadToUrl === true;
  const [urlId, setUrlId] = useState(() => useUrl && epoch === 0 ? readThreadId() : undefined);
  useEffect(() => {
    if (!useUrl) return;
    const onPopState = () => setUrlId(readThreadId());
    if (epoch !== 0) writeThreadId(undefined, true);
    onPopState();
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [useUrl, epoch]);

  const navigation: ConversationRuntimeProviderProps["threadNavigation"] = controlled
    ? { threadId, onChange: id => onThreadIdChange?.(id) }
    : useUrl ? {
        threadId: urlId,
        onChange(id, replace) {
          writeThreadId(id, replace);
          setUrlId(id);
        },
      } : undefined;
  // Only seed the binding once. Subsequent navigation goes through assistant-ui
  // so background threads keep their existing runtime and in-flight requests.
  const [initialId] = useState(() => epoch === 0
    ? (navigation ? navigation.threadId : initialThreadId)
    : undefined);
  return { initialId, navigation };
}
