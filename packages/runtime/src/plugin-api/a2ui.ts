import { useAgUiSendA2uiAction } from '@assistant-ui/react-ag-ui';
import { useCallback, useSyncExternalStore } from 'react';
import { useConversationRuntimeBridge } from '../ConversationRuntimeBridgeContext.js';

/** Continue the current conversation with a native A2UI user action. */
export function useConversationA2uiAction(artifact?: unknown): (action: Readonly<Record<string, unknown>>) => void {
  const send = useAgUiSendA2uiAction();
  const { agentRuntime, toolResults } = useConversationRuntimeBridge();
  return useCallback(action => {
    if (artifact !== undefined && !toolResults?.isLiveArtifact(artifact)) return;
    if (!agentRuntime.canContinue()) return;
    send(action);
  }, [agentRuntime, toolResults, artifact, send]);
}

const noUpdates = () => () => {};
const unavailable = () => false;

/** Activity provenance excludes historical imports and unsuccessful runs. */
export function useConversationActivityArtifact(artifact: unknown): boolean {
  const { toolResults } = useConversationRuntimeBridge();
  return useSyncExternalStore(toolResults?.subscribe ?? noUpdates,
    () => toolResults?.isLiveArtifact(artifact) ?? false, unavailable);
}
