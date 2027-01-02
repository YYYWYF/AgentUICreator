import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const send = frame => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const result = (id, value) => send({ id, result: value });
const pending = new Map();
const sessions = new Map();
const mcpConnections = new Map();
let serial = 0;
const update = (sessionId, value) => send({ method: "session/update", params: { sessionId, update: value } });
const ask = (method, params) => new Promise(resolve => {
  const id = "agent-" + ++serial;
  pending.set(id, resolve);
  send({ id, method, params });
});

async function mcp(session, method, params) {
  const declared = session.params.mcpServers.find(item => item.name === "creator");
  if (!declared) throw Error("Missing Creator MCP configuration");
  const server = mcpConnections.get(declared.url) ?? declared;
  if (process.env.MOCK_ACP_CACHE_MCP_BY_URL === "1") mcpConnections.set(declared.url, server);
  const response = await fetch(server.url, { method: "POST",
    headers: { ...Object.fromEntries(server.headers.map(({ name, value }) => [name, value])), "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++serial, method, params }) });
  const message = await response.json();
  if (message.error) throw Error(JSON.stringify(message.error));
  return message.result;
}
async function call(session, name, args) {
  const result = await mcp(session, "tools/call", { name, arguments: args });
  return JSON.parse(result.content[0].text);
}
const textUpdate = (sessionId, text) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

async function handle({ id, method, params, result: reply }) {
  if (!method) {
    pending.get(id)?.(reply);
    pending.delete(id);
    return;
  }
  if (method === "initialize") {
    if (Object.keys(process.env).some(key => /^CREATOR_MODEL_/i.test(key))) throw Error("Creator model credentials leaked");
    if (!params.clientCapabilities.elicitation?.form) throw Error("Missing form support");
    result(id, {
      protocolVersion: 1,
      agentCapabilities: {
        mcpCapabilities: { http: process.env.MOCK_ACP_NO_HTTP_MCP !== "1" },
        sessionCapabilities: process.env.MOCK_ACP_NO_ADDITIONAL_DIRS === "1" ? {} : { additionalDirectories: {} },
      },
    });
  } else if (method === "session/new") {
    if (process.env.MOCK_ACP_NO_ADDITIONAL_DIRS === "1" && params.additionalDirectories !== undefined) {
      throw Error("Unexpected additionalDirectories");
    }
    const sessionId = "mock-" + ++serial;
    sessions.set(sessionId, { params, prompts: 0 });
    const initialMode = process.env.MOCK_ACP_INITIAL_MODE;
    result(id, initialMode
      ? { sessionId, modes: { currentModeId: initialMode, availableModes: [{ id: initialMode, name: initialMode }] } }
      : { sessionId });
  } else if (method === "session/set_mode") {
    if (params.modeId !== "default") throw Error("Wrong approval mode");
    result(id, {});
  } else if (method === "session/cancel") {
    const session = sessions.get(params.sessionId);
    if (session?.waiting !== undefined) result(session.waiting, { stopReason: "cancelled" });
  } else if (method === "session/prompt") {
    const { sessionId, prompt } = params;
    const session = sessions.get(sessionId);
    const fullPrompt = prompt[0].text;
    let text = fullPrompt.split("\n用户当前请求\n").at(-1);
    if (text.endsWith("-then-exit")) {
      text = text.slice(0, -"-then-exit".length);
      setInterval(() => {
        if (existsSync("disconnect-acp-fixture")) process.exit(12);
      }, 20).unref();
    }
    session.prompts++;
    if (text === "invalid-frame") return process.stdout.write("not JSON\n");
    if (text === "oversized-frame") return process.stdout.write("a".repeat(8 * 1024 * 1024 + 1));
    if (text === "process-tree") {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true, shell: false });
      setInterval(() => {}, 1000);
      textUpdate(sessionId, String(child.pid));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "wait") {
      session.waiting = id;
      update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "waiting" } });
      return;
    }
    if (text === "permission") {
      const options = [
        { optionId: "approve_thread", name: "Allow", kind: "allow_always" },
        { optionId: "reject_with_feedback", name: "Reject with feedback", kind: "reject_once" },
      ];
      const toolCall = { toolCallId: "approval", title: "edit_file", kind: "edit" };
      const response = await ask("session/request_permission", { sessionId, toolCall, options });
      const feedback = await ask("elicitation/create", { sessionId, mode: "form", message: "Feedback", requestedSchema: { type: "object", properties: { feedback: { type: "string" } } } });
      update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify({ response, feedback }) } });
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "bare-inspect") {
      const options = [
        { optionId: "approve_thread", name: "Allow", kind: "allow_always" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ];
      const editPermission = await ask("session/request_permission", {
        sessionId,
        toolCall: { toolCallId: "bare-edit", title: "edit_file", kind: "edit" },
        options,
      });
      textUpdate(sessionId, JSON.stringify({
        mcpServers: session.params.mcpServers,
        additionalDirectories: session.params.additionalDirectories ?? null,
        fullPrompt,
        editPermission,
        harnessEnv: {
          baseUrl: process.env.HARNESS_BASE_URL ?? null,
          model: process.env.HARNESS_MODEL ?? null,
          apiKey: process.env.HARNESS_API_KEY ?? null,
          apiKeyEnv: process.env.HARNESS_API_KEY_ENV ?? null,
        },
      }));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "ask") {
      const answer = await ask("elicitation/create", { sessionId, mode: "form", message: "Choose",
        requestedSchema: { type: "object", required: ["q_0", "q_1"], properties: {
          q_0: { type: "string", title: "Color", oneOf: [{ const: "red", title: "Red" }, { const: "blue", title: "Blue" }] },
          q_1: { type: "array", title: "Sizes", items: { anyOf: [{ const: "sm", title: "Small" }, { const: "lg", title: "Large" }] } },
        } } });
      textUpdate(sessionId, JSON.stringify({ sessionId, prompts: session.prompts, answer }));
      result(id, { stopReason: answer?.action === "cancel" ? "cancelled" : "end_turn" });
      return;
    }
    if (text === "ask-other") {
      const answer = await ask("elicitation/create", { sessionId, mode: "form", message: "Choose with other",
        requestedSchema: { type: "object", required: ["q_0", "q_1"], properties: {
          q_0: { type: "string", title: "Color", oneOf: [{ const: "red", title: "Red" }, { const: "blue", title: "Blue" }] },
          q_0_other: { type: "string", title: "其他（可选）" },
          q_1: { type: "array", title: "Sizes", items: { anyOf: [{ const: "sm", title: "Small" }, { const: "lg", title: "Large" }] } },
          q_1_other: { type: "string", title: "其他（可选）" },
        } } });
      textUpdate(sessionId, JSON.stringify({ sessionId, prompts: session.prompts, answer }));
      result(id, { stopReason: answer?.action === "cancel" ? "cancelled" : "end_turn" });
      return;
    }
    if (text === "list" || text === "inventory") {
      const serverInfo = await mcp(session, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
      const { tools } = await mcp(session, "tools/list", {});
      const edit = text === "list" ? await call(session, "create_ui_source_file", { path: "src/ui/forbidden.ts", content: "" }) : undefined;
      const skill = text === "list" ? await call(session, "read_file", { file_path: "/skills/task-guidance/SKILL.md", limit: 5 }) : undefined;
      const badSkill = text === "list" ? await call(session, "read_file", { file_path: "../package.json" }) : undefined;
      textUpdate(sessionId, JSON.stringify({
        sessionId, tools, serverInfo, edit, skill, badSkill,
        additionalDirectories: session.params.additionalDirectories ?? null,
        firstPrompt: fullPrompt,
      }));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "observe") {
      const observed = await call(session, "inspect_runtime_layout", {});
      textUpdate(sessionId, JSON.stringify(observed));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "预览一事通登录接入差异") {
      const preview = await call(session, "connect_yst_login", { preview: true });
      textUpdate(sessionId, JSON.stringify(preview));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "独立应用接入一事通登录，侧栏底部显示账号和退出入口") {
      const preview = await call(session, "connect_yst_login", { preview: true, account: true });
      const response = preview.ok ? await call(session, "connect_yst_login", { preview: false, account: true }) : preview;
      textUpdate(sessionId, JSON.stringify(response));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "takeover") {
      const response = await call(session, "takeover_plugin_source", { pluginId: "composer" });
      textUpdate(sessionId, JSON.stringify(response));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "purge") {
      const response = await call(session, "purge_ui_plugin", { pluginId: "copy-action" });
      textUpdate(sessionId, JSON.stringify(response));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text === "develop") {
      const response = await call(session, "prepare_ui_plugin_development", {
        targetPluginId: "example-card", desiredOutcome: "Create an isolated development fixture.",
      });
      textUpdate(sessionId, JSON.stringify(response));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text.startsWith("Creator Host executed")) {
      const applied = JSON.parse(text.split("\n").at(-1));
      if (applied.targetPluginId === "example-card") {
        const edit = await call(session, "create_ui_source_file", { path: "src/ui/plugins/example-card/marker.ts", content: "export const authorized = true;\n" });
        if (!edit.ok) throw Error(JSON.stringify(edit));
      }
      textUpdate(sessionId, JSON.stringify({ sessionId, prompts: session.prompts, applied }));
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text.startsWith("mutate:")) {
      const mutation = await call(session, "mutate_app_ui_model", JSON.parse(text.slice("mutate:".length)));
      if (!mutation.ok) throw Error(JSON.stringify(mutation));
      const edit = await call(session, "edit_file", {
        file_path: "src/ui/fixture.ts", old_string: "= 1", new_string: '= "broken"',
      });
      if (!edit.ok) throw Error(JSON.stringify(edit));
      textUpdate(sessionId, "Changed composition and source");
      result(id, { stopReason: "end_turn" });
      return;
    }
    if (text.startsWith("Creator static validation failed")) {
      if (!text.includes("TS2322")) {
        textUpdate(sessionId, "Static issues remain");
        result(id, { stopReason: "end_turn" });
        return;
      }
      const edit = await call(session, "edit_file", {
        file_path: "src/ui/fixture.ts", old_string: '= "broken"', new_string: "= 2",
      });
      if (!edit.ok) throw Error(JSON.stringify(edit));
      textUpdate(sessionId, "Repaired the introduced diagnostic");
      result(id, { stopReason: "end_turn" });
      return;
    }
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: sessionId + ":" + session.prompts + ":" + text } });
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "call-1", title: "creator_read_creator_documentation", status: "pending", rawInput: {} });
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed", rawOutput: "ok" });
    result(id, { stopReason: "end_turn" });
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  void handle(JSON.parse(line)).catch(error => { console.error(error); process.exit(1); });
}
