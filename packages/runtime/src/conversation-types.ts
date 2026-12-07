import type { Context, Message } from "@ag-ui/client";

/** Synchronous initial title from the first user message's text. Blank results use that text. */
export type ConversationTitleGenerator = (firstMessageText: string) => string | undefined;

/** Synchronous Host context for each outgoing run, including interrupt resumes. */
export type ConversationRunContextGetter = (input: {
  readonly messages: readonly Message[];
  readonly runConfig: { readonly custom?: Record<string, unknown> } | undefined;
}) => readonly Context[];

export interface ConversationStarterSuggestion {
  prompt: string;
  title?: string | undefined;
  label?: string | undefined;
}
