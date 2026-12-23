import { Agent } from "./agent-ui";
import { conversationConnection } from "./agent-ui/services/conversations/data-source";
import connection from "./backend-connection.json";

// Default the history service to the route beside the chat endpoint; projects can override it.
conversationConnection.endpoint ??= connection.endpoint.replace(/\/chat-agui$/, "/chat");

export function AgentMount() {
  return (
    <Agent
      locale="__AGENT_UI_LOCALE__"
      endpoint={connection.endpoint}
      attachments={{ accept: "*", maxSizeBytes: Number.MAX_SAFE_INTEGER }}
    />
  );
}
