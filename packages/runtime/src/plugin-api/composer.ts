import { createContext } from "react";
import type { AgentComposerController } from "../composer.js";

/** The same native draft controller used by the Host, scoped to the active thread. */
export const ConversationComposerContext = createContext<AgentComposerController | null>(null);

export interface ConversationComposerRunConfig {
  readonly custom?: Record<string, unknown>;
}
