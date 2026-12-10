import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { AcpClient } from "../src/agent/acp/client.js";
import { AcpEventMapper } from "../src/agent/acp/eventMapper.js";

const mockAgent = fileURLToPath(new URL("./fixtures/mock-acp-agent.mjs", import.meta.url));
let root: string;
let client: AcpClient;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "creator-acp 测试-"));
  client = new AcpClient({ executable: process.execPath, args: [mockAgent], env: {} }, root, 5_000);
  await client.initialize("0.0.0");
});
afterEach(async () => {
  await client.dispose();
  await rm(root, { recursive: true, force: true });
});

test("uses stdio, maps ordered stream frames, normalizes tool names and reuses the selected ACP session", async () => {
  const { sessionId, defaultModeSupported, additionalDirectoriesSupported } = await client.newSession([], [root]);
  expect(defaultModeSupported).toBe(true);
  expect(additionalDirectoriesSupported).toBe(true);
  const events: Record<string, unknown>[] = [];
  const registered = new Set(["read_creator_documentation"]);
  const mapper = new AcpEventMapper(async event => { events.push(event); }, undefined, registered);
  const handler: Parameters<AcpClient["prompt"]>[2] = {
    sessionUpdate: ({ update }) => mapper.update(update),
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
  };
  expect(await client.prompt(sessionId, "first", handler)).toMatchObject({ stopReason: "end_turn" });
  await mapper.close();
  expect(events.map(event => event.type)).toEqual(["TEXT_MESSAGE_START", "TEXT_MESSAGE_CONTENT", "TEXT_MESSAGE_END", "TOOL_CALL_START", "TOOL_CALL_ARGS", "TOOL_CALL_END", "TOOL_CALL_RESULT"]);
  expect(events[1]?.delta).toBe(sessionId + ":1:first");
  expect(events[3]?.toolCallName).toBe("read_creator_documentation");
  const next = new AcpEventMapper(async event => { events.push(event); }, undefined, registered);
  await client.prompt(sessionId, "second", { ...handler, sessionUpdate: ({ update }) => next.update(update) });
  await next.close();
  expect(events[8]?.delta).toBe(sessionId + ":2:second");
});

test.each([["invalid-frame", "CREATOR_ACP_FRAME_INVALID"], ["oversized-frame", "CREATOR_ACP_FRAME_TOO_LARGE"]])("disconnects on %s", async (prompt, code) => {
  const { sessionId } = await client.newSession([]);
  await expect(client.prompt(sessionId, prompt, { sessionUpdate: async () => {},
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }) })).rejects.toMatchObject({ code });
  expect(client.usable).toBe(false);
});

test("sends session/cancel and closes stdin on disposal", async () => {
  const { sessionId } = await client.newSession([]);
  const result = await client.prompt(sessionId, "wait", {
    sessionUpdate: async () => { client.cancel(sessionId); },
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
  });
  expect(result.stopReason).toBe("cancelled");
  await client.dispose();
  expect(client.usable).toBe(false);
});

test("reaps a child process tree when the mock Agent ignores stdin EOF", async () => {
  const { sessionId } = await client.newSession([]);
  let pid = 0;
  await client.prompt(sessionId, "process-tree", {
    sessionUpdate: async ({ update }) => {
      if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") pid = Number(update.content.text);
    },
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
  });
  expect(pid).toBeGreaterThan(0);
  await client.dispose();
  await expect.poll(() => {
    try { process.kill(pid, 0); return true; }
    catch (error) { if (error instanceof Error && "code" in error && error.code === "ESRCH") return false; throw error; }
  }).toBe(false);
}, 15_000);

test("rejects HTTP MCP sessions when the Agent does not advertise HTTP MCP capability", async () => {
  const limited = new AcpClient({ executable: process.execPath, args: [mockAgent], env: { MOCK_ACP_NO_HTTP_MCP: "1" } }, root, 5_000);
  try {
    await limited.initialize("0.0.0");
    await expect(limited.newSession([{ type: "http", name: "creator", url: "http://127.0.0.1:9999/mcp", headers: [] }]))
      .rejects.toMatchObject({ code: "CREATOR_ACP_HTTP_MCP_UNSUPPORTED" });
  } finally {
    await limited.dispose();
  }
});

test("omits additionalDirectories when unsupported and surfaces non-default initial modes", async () => {
  const limited = new AcpClient({
    executable: process.execPath,
    args: [mockAgent],
    env: { MOCK_ACP_NO_ADDITIONAL_DIRS: "1", MOCK_ACP_INITIAL_MODE: "yolo" },
  }, root, 5_000);
  try {
    await limited.initialize("0.0.0");
    expect(limited.supportsAdditionalDirectories).toBe(false);
    const session = await limited.newSession([], [root]);
    expect(session).toMatchObject({ additionalDirectoriesSupported: false, defaultModeSupported: false, currentModeId: "yolo" });
  } finally {
    await limited.dispose();
  }
});
