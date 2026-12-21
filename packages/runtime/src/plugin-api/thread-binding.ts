import type { ConversationThreadBinding } from "../threads/types.js";
export const AGENT_UI_THREAD_BINDING_SERVICE = "agent-ui.thread-binding";
export interface ConversationThreadBindingOptions {
  initialThreadId?: string | undefined;
  currentThreadId?: string | undefined;
}
export type DisposableConversationThreadBinding = ConversationThreadBinding & {
  dispose?(): void;
};
export type ConversationThreadBindingFactory = (
  options: ConversationThreadBindingOptions,
) => DisposableConversationThreadBinding;
declare module "@za38.03/agent-ui-runtime/contracts" {
  interface UIPluginServiceMap {
    [AGENT_UI_THREAD_BINDING_SERVICE]: ConversationThreadBindingFactory;
  }
}
