import type { ComposerSetTextOptions, CreateAttachment, QuoteInfo, ThreadComposerState } from "@assistant-ui/core";
import type { ConversationComposerRunConfig } from "./plugin-api/composer.js";

export type AgentComposerAttachmentInput = CreateAttachment;
export type AgentComposerSetTextOptions = ComposerSetTextOptions;
export type AgentComposerQuote = QuoteInfo;
export type AgentComposerRunConfig = ConversationComposerRunConfig;
export type AgentComposerSnapshot = ThreadComposerState & {
  readonly isRunning: boolean;
  readonly attachmentsEnabled: boolean;
  readonly disabled: boolean;
};

/** Operations on the selected thread's existing native draft. Sending stays on the Agent. */
export interface AgentComposerController {
  getSnapshot(): AgentComposerSnapshot;
  subscribe(listener: () => void): () => void;
  setText(text: string, options?: AgentComposerSetTextOptions): void;
  setQuote(quote: AgentComposerQuote | undefined): void;
  setRunConfig(config: AgentComposerRunConfig): void;
  addAttachment(input: File | AgentComposerAttachmentInput): Promise<void>;
  removeAttachment(id: string): Promise<void>;
  clearAttachments(): Promise<void>;
  reset(): Promise<void>;
  startDictation(): void;
  stopDictation(): void;
}
