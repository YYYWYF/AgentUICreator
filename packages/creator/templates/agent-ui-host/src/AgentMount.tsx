import { Agent } from "./agent-ui";
import { conversationConnection } from "./agent-ui/services/conversations/data-source";
import connection from "./backend-connection.json";

// Only the frontend-only template opts out. A same-origin backend may have no proxy origin.
if (!("autoConnectHistory" in connection) || connection.autoConnectHistory) {
  conversationConnection.endpoint ??= connection.endpoint.replace(/\/chat-agui$/, "/chat");
}

export function AgentMount() {
  return (
    <Agent
      locale="__AGENT_UI_LOCALE__"
      endpoint={connection.endpoint}
      attachments={{ accept: "*", maxSizeBytes: Number.MAX_SAFE_INTEGER }}
    />
  );
}
