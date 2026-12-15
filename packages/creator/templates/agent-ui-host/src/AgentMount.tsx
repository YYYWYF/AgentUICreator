import { Agent } from "./agent-ui";
import connection from "./backend-connection.json";

export function AgentMount() {
  return (
    <Agent
      locale="__AGENT_UI_LOCALE__"
      endpoint={connection.endpoint}
      attachments={{ accept: "*", maxSizeBytes: Number.MAX_SAFE_INTEGER }}
    />
  );
}
