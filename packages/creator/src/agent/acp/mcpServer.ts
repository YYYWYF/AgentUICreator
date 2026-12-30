import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { isRecord } from "../runtimeContract.js";
import { TOOL_GROUPS, visibleTool, type CreatorToolHandler, type ToolContext } from "../tool-handlers.js";

type Input = Record<string, unknown>;

/**
 * Built-in filesystem/search/control tools that are either provided natively by
 * the external Coding Agent (ls/glob/grep), handled via ACP elicitation
 * (ask_user_question), or specific to the built-in LangChain runtime
 * (enable_creator_tools, read_creator_context).
 */
export const ACP_EXCLUDED_TOOLS = new Set([
  "ls",
  "glob",
  "grep",
  "ask_user_question",
  "enable_creator_tools",
  "read_creator_context",
]);

const allGroups = new Set(Object.keys(TOOL_GROUPS));

const purgeInputSchema = z.strictObject({
  pluginId: z.string().min(1),
  instanceIds: z.array(z.string().min(1)).max(500).optional(),
});

export interface AcpToolContext {
  context: ToolContext;
  handlers: Map<string, CreatorToolHandler>;
  invoke(name: string, input: Input): Promise<string>;
}

export function normalizeInputSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _metaSchema, ...rest } = schema;
  const normalized: Record<string, unknown> = { ...rest };
  if (typeof normalized.type !== "string") normalized.type = "object";
  // Zero-argument Operator schemas omit `properties`; consumers such as LangChain
  // BaseTool.args read `schema["properties"]` directly and fail without it.
  if (!isRecord(normalized.properties)) normalized.properties = {};
  return normalized;
}

function jsonSchemaFor(name: string, handler: CreatorToolHandler): Record<string, unknown> {
  if (name === "purge_ui_plugin") return normalizeInputSchema(z.toJSONSchema(purgeInputSchema));
  if (handler.schema instanceof z.ZodType) return normalizeInputSchema(z.toJSONSchema(handler.schema));
  return normalizeInputSchema(handler.schema);
}

export function exposedAcpToolNames(
  handlers: ReadonlyMap<string, CreatorToolHandler>,
  context: ToolContext,
): Set<string> {
  // MCP exposes domain tools directly; LangChain tool groups only gate the built-in menu.
  const visibility = { ...context, groups: allGroups };
  const exposed = new Set<string>();
  for (const name of handlers.keys()) {
    if (!ACP_EXCLUDED_TOOLS.has(name) && visibleTool(name, visibility)) exposed.add(name);
  }
  return exposed;
}

function toolDefinitions(active: AcpToolContext) {
  const exposed = exposedAcpToolNames(active.handlers, active.context);
  return new Map([...exposed].map(name => {
    const handler = active.handlers.get(name)!;
    return [name, {
      description: handler.description,
      inputSchema: jsonSchemaFor(name, handler),
    }] as const;
  }));
}

const MAX_BODY = 2 * 1024 * 1024;
const MCP_VERSION = "2025-03-26";
async function readRequest(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BODY) throw new Error("MCP_REQUEST_TOO_LARGE");
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function handleCreatorMcp(
  req: IncomingMessage, res: ServerResponse, getContext: (threadId: string) => AcpToolContext | undefined, version: string,
) {
  if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${req.socket.localPort}`) {
    res.writeHead(403).end();
    return;
  }
  if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
  let id: string | number | null = null;
  const send = (payload: object) => {
    res.writeHead(200, { "Content-Type": "application/json", "MCP-Protocol-Version": MCP_VERSION });
    res.end(JSON.stringify({ jsonrpc: "2.0", id, ...payload }));
  };
  const fail = (code: number, message: string) => send({ error: { code, message } });
  const thread = req.headers["x-creator-thread-id"];
  const active = typeof thread === "string" ? getContext(thread) : undefined;
  const raw = await readRequest(req).catch(() => undefined);
  if (raw === undefined) { fail(-32700, "Invalid JSON-RPC body"); return; }
  if (!isRecord(raw) || raw.jsonrpc !== "2.0" || typeof raw.method !== "string" ||
    (raw.id !== undefined && typeof raw.id !== "string" && typeof raw.id !== "number")) {
    fail(-32600, "Invalid JSON-RPC request");
    return;
  }
  id = raw.id ?? null;
  if (raw.id === undefined) { res.writeHead(202).end(); return; }
  if (raw.method === "initialize") {
    send({ result: { protocolVersion: MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "agent-ui-creator", version } } });
    return;
  }
  if (raw.method === "ping") { send({ result: {} }); return; }
  if (raw.method !== "tools/list" && raw.method !== "tools/call") { fail(-32601, "Method not found"); return; }
  if (!active || typeof thread !== "string" || getContext(thread) !== active || active.context.signal.aborted) {
    fail(-32001, "CREATOR_MCP_CONTEXT_UNAVAILABLE");
    return;
  }
  switch (raw.method) {
    case "tools/list":
      send({ result: { tools: [...toolDefinitions(active)].map(([name, tool]) => ({ name, description: tool.description, inputSchema: tool.inputSchema })) } });
      return;
    case "tools/call": {
      const name = isRecord(raw.params) && typeof raw.params.name === "string" ? raw.params.name : "";
      const tool = toolDefinitions(active).get(name);
      const rawArgs = isRecord(raw.params) ? raw.params.arguments ?? {} : {};
      let text: string;
      if (!tool) {
        text = JSON.stringify({ ok: false, error: { code: "CREATOR_TOOL_NOT_AVAILABLE", message: "The tool is unavailable for this run." } });
      } else if (!isRecord(rawArgs)) {
        text = JSON.stringify({ ok: false, error: { code: "CREATOR_TOOL_INPUT_INVALID", message: "Tool arguments must be a JSON object." } });
      } else {
        let input: Input | undefined = rawArgs;
        if (name === "purge_ui_plugin") {
          const parsed = purgeInputSchema.safeParse(rawArgs);
          input = parsed.success ? parsed.data : undefined;
        }
        if (!input) {
          text = JSON.stringify({ ok: false, error: { code: "CREATOR_TOOL_INPUT_INVALID", message: "Use the declared purge_ui_plugin input." } });
        } else {
          try { text = await active.invoke(name, input); }
          catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : message.split(":")[0];
            text = JSON.stringify({ ok: false, error: { code, message } });
          }
        }
      }
      send({ result: { content: [{ type: "text", text }], isError: false } });
      return;
    }
  }
}
