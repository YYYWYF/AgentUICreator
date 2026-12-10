/**
 * Built-in Coding Agent tool names that must NEVER match a Creator MCP tool
 * when passed without a `creator` MCP server namespace prefix (for example
 * bare `edit_file` or `read_file` belong to the Agent itself, whereas
 * `creator_edit_file` / `mcp__creator__edit_file` belong to Creator's MCP).
 */
const builtInToolNames = new Set([
  "edit_file",
  "read_file",
  "write_file",
  "delete_file",
  "move_file",
  "execute",
  "bash",
  "shell",
  "run_command",
  "apply_patch",
  "patch",
  "edit",
  "write",
]);

/**
 * Resolve a Creator MCP tool name from an Agent-qualified tool title/name
 * against the active run's registered MCP tool whitelist.
 *
 * Accepts `creator`-scoped server namespaces across ACP Agents
 * (`creator_<name>`, `mcp__creator__<name>`, `creator/<name>`, `creator:<name>`,
 * `creator.<name>`, `mcp:creator:<name>`) as well as bare Creator-specific
 * domain tool names (excluding generic built-in Coding Agent tool names).
 * Rejects unregistered names and tools owned by other MCP servers.
 */
export function creatorMcpToolName(
  raw: string,
  registered: ReadonlySet<string>,
): string | undefined {
  const token = /^([A-Za-z0-9_/:.-]+)(?:$|[ (])/u.exec(raw.trim())?.[1];
  if (!token) return undefined;
  const qualified = /^(?:mcp(?:__|:|\/|\.))?creator(?:__|_|:|\/|\.)([a-z][a-z0-9_]*)$/u.exec(token)?.[1];
  if (qualified && registered.has(qualified)) return qualified;
  if (!builtInToolNames.has(token) && registered.has(token)) return token;
  return undefined;
}
