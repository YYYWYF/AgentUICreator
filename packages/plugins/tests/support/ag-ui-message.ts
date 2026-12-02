interface MessageIdentity {
  readonly id: string;
  readonly metadata?: {
    readonly custom?: Readonly<Record<string, unknown>>;
  };
}

/** Live messages keep their local ID; AG-UI's ID is recorded separately. */
export function getAgUiMessageId(message: MessageIdentity): string {
  const agui = message.metadata?.custom?.agui;
  return typeof agui === "object" && agui !== null && "messageId" in agui && typeof agui.messageId === "string"
    ? agui.messageId
    : message.id;
}

export function findAgUiMessage<T extends MessageIdentity>(messages: readonly T[], id: string): T {
  const message = messages.find(item => getAgUiMessageId(item) === id);
  if (!message) throw new Error(`AG-UI fixture message ${id} was not found`);
  return message;
}
