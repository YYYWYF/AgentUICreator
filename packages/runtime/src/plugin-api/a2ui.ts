import { useAgUiSendA2uiAction } from '@assistant-ui/react-ag-ui';
import { useSyncExternalStore } from 'react';
import { useConversationRuntimeBridge } from '../ConversationRuntimeBridgeContext.js';

/** Continue the current conversation with a native A2UI user action. */
export function useConversationA2uiAction(): (action: Readonly<Record<string, unknown>>) => void {
  return useAgUiSendA2uiAction();
}

const noUpdates = () => () => {};
const unavailable = () => false;

/** Observe whether a specific artifact was delivered by this Thread's live A2UI stream. */
export function useConversationA2uiActionAvailable(toolCallId: string, artifact: unknown): boolean {
  const source = useConversationRuntimeBridge().a2uiActions;
  return useSyncExternalStore(source?.subscribe ?? noUpdates, () => source?.has(toolCallId, artifact) ?? false, unavailable);
}
