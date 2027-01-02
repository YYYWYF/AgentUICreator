import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type TestContext } from "vitest";
import { initializeAgentUIProject } from "@za38.03/agent-ui-creator/bootstrap";
import { createAgentUIInitializationHost } from "@za38.03/agent-ui-creator/project/dev";
import { CreatorProcessManager } from "../src/CreatorProcessManager.js";
import { requestOperator } from "../src/agent/operator.js";
import { expectYstScaffoldParity, initializeYstHost } from "./support/yst-host.js";
import { isRecord } from "../src/agent/runtimeContract.js";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const mockAgent = fileURLToPath(new URL("./fixtures/mock-acp-agent.mjs", import.meta.url));
async function fixture(
  context: TestContext,
  mode = "domain-write",
  initialize: boolean | "platform" = false,
  verificationMode = "static_only",
  extraEnv: Record<string, string | undefined> = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), "Creator ACP 中文-"));
  const logs: string[] = [];
  const environment: NodeJS.ProcessEnv = {
    ...process.env, CREATOR_RUNTIME_ENGINE: "acp", CREATOR_ACP_BARE: "0", CREATOR_AGENT_MODE: mode, CREATOR_VERIFICATION_MODE: verificationMode,
    CREATOR_ACP_EXECUTABLE: process.execPath, CREATOR_ACP_ARGS_JSON: JSON.stringify([mockAgent]), CREATOR_MODEL_API_KEY: "fixture-only",
    CREATOR_MODEL_MAX_RETRIES: "ignored-in-acp", CREATOR_HOT_RELOAD: "false",
  };
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value === undefined) delete environment[key];
    else environment[key] = value;
  }
  const manager = new CreatorProcessManager({ projectRoot: root, log: line => logs.push(line), environment });
  context.onTestFinished(async () => {
    try { await manager.dispose(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  if (initialize === "platform") await initializeYstHost(root);
  else if (initialize) {
    await mkdir(path.join(root, "src"));
    const packageNames = ["@za38.03/agent-ui-core", "@za38.03/agent-ui-renderer", "@za38.03/agent-ui-runtime", "@za38.03/agent-ui-plugins",
      "react", "react-dom", "typescript"];
    const dependencies: Record<string, string> = {};
    for (const name of packageNames) {
      const installed = path.join(packageRoot, "node_modules", name);
      const manifest: unknown = JSON.parse(await readFile(path.join(installed, "package.json"), "utf8"));
      if (!isRecord(manifest) || typeof manifest.version !== "string") throw new Error("TEST_FIXTURE_PACKAGE_INVALID");
      dependencies[name] = manifest.version;
      const target = path.join(root, "node_modules", name);
      await mkdir(path.dirname(target), { recursive: true });
      await symlink(installed, target, process.platform === "win32" ? "junction" : "dir");
    }
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "creator-acp-fixture", private: true, type: "module", packageManager: "pnpm@8.12.0", dependencies,
      scripts: { typecheck: "node ./node_modules/typescript/lib/tsc.js -p tsconfig.fixture.json" },
    }));
    await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '6.0'\n");
    await writeFile(path.join(root, "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx", strict: true, skipLibCheck: true },
      include: ["src"],
    }));
    await writeFile(path.join(root, "tsconfig.fixture.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, skipLibCheck: true }, include: ["src/ui/fixture.ts"],
    }));
    await initializeAgentUIProject({ projectRoot: root, mode: "assistant", sourceRoot: "src/ui" }, createAgentUIInitializationHost());
    await writeFile(path.join(root, "src/ui/fixture.ts"), "export const count: number = 1;\n");
  }
  const { authToken, port } = await manager.ensureStarted();
  const base = `http://127.0.0.1:${port}`;
  const headers = { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" };
  const post = (route: string, body: unknown) => fetch(base + route, { method: "POST", headers, body: JSON.stringify(body) });
  const run = async (runId: string, content: string, resume?: { interruptId: string; answers: Record<string, string[]> }, threadId = "fixture", creatorTools?: "yst-login") => {
    const response = await post("/creator", { threadId, runId, messages: [{ role: "user", content }],
      forwardedProps: resume ? { command: { resume } } : { creatorTools } });
    const body = await response.text();
    expect(response.ok, `${body}\n${logs.join("\n")}`).toBe(true);
    return body.split("\n").flatMap(line => {
      if (!line.startsWith("data: ")) return [];
      const event: unknown = JSON.parse(line.slice(6));
      return isRecord(event) ? [event] : [];
    });
  };
  return { root, base, headers, post, run, logs, manager };
}

const answerFrom = (events: Record<string, unknown>[], choices: string[][]) => {
  const interrupt = events.find(event => event.name === "on_interrupt")?.value;
  if (!isRecord(interrupt) || typeof interrupt.id !== "string" || !isRecord(interrupt.metadata) || !Array.isArray(interrupt.metadata.steps)) {
    throw new Error(JSON.stringify(events));
  }
  const steps: unknown[] = interrupt.metadata.steps;
  const answers = Object.fromEntries(steps.map((step, index) => {
    if (!isRecord(step) || typeof step.id !== "string") throw new Error("Missing step ID");
    return [step.id, choices[index] ?? []];
  }));
  return { interruptId: interrupt.id, answers };
};

async function disconnectPendingAgent(fixtureRun: Awaited<ReturnType<typeof fixture>>) {
  const marker = path.join(fixtureRun.root, "disconnect-acp-fixture");
  await writeFile(marker, "");
  await expect.poll(async () => {
    const health = await fetch(fixtureRun.base + "/health", { headers: fixtureRun.headers });
    return health.json();
  }, { timeout: 5_000 }).toMatchObject({ status: "ok", busy: false });
  await rm(marker);
}

test.concurrent("authenticates MCP and advertises only read-only and static actions for the active thread", async context => {
  const f = await fixture(context, "domain-read");
  const rpc = (method: string) => ({ jsonrpc: "2.0", id: 1, method });
  expect((await fetch(f.base + "/mcp", { method: "POST", body: JSON.stringify(rpc("ping")) })).status).toBe(401);
  expect(await (await fetch(f.base + "/health", { headers: f.headers })).json()).toMatchObject({ engine: "acp", runtime: "typescript" });
  const initialized = await f.post("/mcp", rpc("initialize"));
  expect(await initialized.json()).toMatchObject({ result: { protocolVersion: "2025-03-26" } });
  const events = await f.run("mcp-list", "list");
  const heartbeat = await fetch(f.base + "/mcp", {
    method: "POST", headers: { ...f.headers, "X-Creator-Thread-Id": "fixture" }, body: JSON.stringify(rpc("ping")),
  });
  expect(await heartbeat.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  for (const method of ["tools/list", "tools/call"]) {
    const response = await f.post("/mcp", rpc(method));
    expect(await response.json()).toMatchObject({ error: { code: -32001, message: "CREATOR_MCP_CONTEXT_UNAVAILABLE" } });
  }
  const delta = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof delta !== "string") throw new Error(JSON.stringify(events));
  const report = JSON.parse(delta) as {
    tools: { name: string; inputSchema: Record<string, unknown> }[];
    edit: unknown; skill: unknown; badSkill: unknown; serverInfo: unknown;
    additionalDirectories: string[] | null; firstPrompt: string;
  };
  const names = report.tools.map(tool => tool.name);
  expect(names).toContain("inspect_ui_project");
  expect(names).toContain("inspect_static_diagnostics");
  expect(names).toContain("read_file");
  expect(names).toContain("read_creator_documentation");
  expect(names).not.toContain("edit_file");
  expect(names).not.toContain("mutate_app_ui_model");
  expect(names).not.toContain("inspect_runtime_layout");
  for (const excluded of ["ls", "glob", "grep", "ask_user_question", "enable_creator_tools", "read_creator_context"]) {
    expect(names).not.toContain(excluded);
  }
  expect(report.edit).toMatchObject({ ok: false, error: { code: "CREATOR_TOOL_NOT_AVAILABLE" } });
  expect(report.skill).toMatchObject({ ok: true, result: { path: "/skills/task-guidance/SKILL.md" } });
  expect(report.badSkill).toMatchObject({ ok: false });
  expect(report.additionalDirectories).toHaveLength(1);
  expect(report.additionalDirectories?.[0]).toMatch(/skills$/u);
  expect(report.firstPrompt).toContain("task-guidance");
  expect(report.firstPrompt).toContain("Use on demand to choose evidence for Creator tasks");
  expect(report.serverInfo).toMatchObject({ protocolVersion: "2025-03-26" });
}, 15_000);

test.concurrent("keeps MCP tool calls scoped to each ACP session when the client caches connections by URL", async context => {
  const f = await fixture(context, "domain-read", false, "static_only", { MOCK_ACP_CACHE_MCP_BY_URL: "1" });
  const list = async (runId: string, threadId: string) => {
    const events = await f.run(runId, "list", undefined, threadId);
    expect(events.at(-1), JSON.stringify(events.at(-1))).toMatchObject({ type: "RUN_FINISHED", threadId });
    const delta = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
    if (typeof delta !== "string") throw new Error("Missing MCP tool report");
    const report: unknown = JSON.parse(delta);
    expect(report).toMatchObject({
      sessionId: expect.any(String),
      tools: expect.arrayContaining([expect.objectContaining({ name: "read_file" })]),
      skill: { ok: true, result: { path: "/skills/task-guidance/SKILL.md" } },
    });
    if (!isRecord(report) || typeof report.sessionId !== "string") throw new Error("Missing ACP session ID");
    return report.sessionId;
  };
  const first = await list("scope-a1", "thread-a");
  expect(await list("scope-b1", "thread-b")).not.toBe(first);
  expect(await list("scope-a2", "thread-a")).toBe(first);
}, 15_000);

test.concurrent("falls back to MCP /skills paths without additionalDirectories and blocks unsafe initial modes", async context => {
  const fallback = await fixture(context, "domain-read", false, "static_only", { MOCK_ACP_NO_ADDITIONAL_DIRS: "1" });
  const events = await fallback.run("fallback-skills", "list");
  const delta = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof delta !== "string") throw new Error(JSON.stringify(events));
  const report = JSON.parse(delta) as { additionalDirectories: string[] | null; firstPrompt: string; skill: unknown };
  expect(report.additionalDirectories).toBeNull();
  expect(report.firstPrompt).toContain("/skills/task-guidance/SKILL.md:");
  expect(report.skill).toMatchObject({ ok: true, result: { path: "/skills/task-guidance/SKILL.md" } });

  const unsafe = await fixture(context, "domain-write", false, "static_only", { MOCK_ACP_INITIAL_MODE: "yolo" });
  const failed = await unsafe.run("unsafe-initial", "list");
  expect(failed.at(-1)).toMatchObject({ type: "RUN_ERROR", code: "CREATOR_ACP_UNSAFE_MODE" });
}, 15_000);

test.concurrent("defaults to ACP bare mode and bridges Creator model config when engine and bare env are unset", async context => {
  const bare = await fixture(context, "domain-write", false, "static_only", {
    CREATOR_RUNTIME_ENGINE: undefined,
    CREATOR_ACP_BARE: undefined,
    CREATOR_MODEL_BASE_URL: "https://intranet-model.example/v1",
    CREATOR_MODEL_NAME: "intranet-qwen",
    CREATOR_MODEL_API_KEY: "creator-token",
  });
  expect(await (await fetch(bare.base + "/health", { headers: bare.headers })).json()).toMatchObject({ engine: "acp", runtime: "typescript" });
  const events = await bare.run("bare-run", "bare-inspect");
  expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED", result: { completion: "success" } });
  const delta = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof delta !== "string") throw new Error(JSON.stringify(events));
  const report = JSON.parse(delta) as {
    mcpServers: unknown[];
    additionalDirectories: string[] | null;
    fullPrompt: string;
    editPermission: unknown;
    harnessEnv: { baseUrl: string | null; model: string | null; apiKey: string | null; apiKeyEnv: string | null };
  };
  expect(report.mcpServers).toEqual([]);
  expect(report.additionalDirectories).toBeNull();
  expect(report.fullPrompt).toBe("bare-inspect");
  expect(report.editPermission).toEqual({ outcome: { outcome: "selected", optionId: "approve_thread" } });
  expect(report.harnessEnv).toEqual({
    baseUrl: "https://intranet-model.example/v1",
    model: "intranet-qwen",
    apiKey: "creator-token",
    apiKeyEnv: "HARNESS_API_KEY",
  });
  const mcpList = await bare.post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(await mcpList.json()).toMatchObject({ error: { code: -32001, message: "CREATOR_MCP_CONTEXT_UNAVAILABLE" } });
}, 15_000);

test("applies composition and exact source edits, repairs introduced TS errors, and undo/reapply retains both changes", async context => {
  const f = await fixture(context, "domain-write", true);
  const modelPath = path.join(f.root, "src/ui/app-ui.json");
  const sourcePath = path.join(f.root, "src/ui/fixture.ts");
  const original = await readFile(modelPath, "utf8");
  const inspected = await requestOperator(f.root, "inspect_ui_project", { view: "composition" });
  const plugins: unknown[] = Array.isArray(inspected.pluginInstances) ? inspected.pluginInstances : [];
  const copy = plugins.filter(isRecord).find(item => item.pluginId === "copy-action");
  if (typeof copy?.id !== "string") throw new Error("Fixture needs enabled copy-action");
  const inventory = await f.run("inventory", "inventory");
  const advertised = inventory.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof advertised !== "string") throw new Error(JSON.stringify(inventory));
  const list = JSON.parse(advertised) as { tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] };
  expect(list.tools).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "edit_file", inputSchema: expect.objectContaining({ type: "object" }) }),
    expect.objectContaining({ name: "mutate_app_ui_model", inputSchema: expect.objectContaining({ type: "object" }) }),
    expect.objectContaining({ name: "takeover_plugin_source", inputSchema: expect.objectContaining({ type: "object" }) }),
    expect.objectContaining({ name: "purge_ui_plugin", inputSchema: expect.objectContaining({ type: "object" }) }),
    expect.objectContaining({ name: "validate_creator_changes", inputSchema: expect.objectContaining({ type: "object" }) }),
  ]));
  expect(list.tools.length).toBeGreaterThanOrEqual(45);
  expect(list.tools.every(tool => !("allOf" in tool.inputSchema))).toBe(true);
  // Zero-argument Operator contracts omit `properties`; MCP must normalize it to `{}`
  // so consumers such as LangChain BaseTool.args do not fail on schema["properties"].
  expect(list.tools.filter(tool => !isRecord(tool.inputSchema.properties))).toEqual([]);
  const runId = "composition-source";
  const events = await f.run(runId, "mutate:" + JSON.stringify({ appUIModelHash: createHash("sha256").update(original).digest("hex"),
    operations: [{ type: "set_plugin_enabled", instanceId: copy.id, enabled: false }] }));
  expect(events.at(-1), JSON.stringify(events) + f.logs.join("\n")).toMatchObject({ type: "RUN_FINISHED", result: {
    completion: "success", toolProtocol: { modelCalls: 2 }, receipt: { transaction: { runId, undoable: true },
      verification: { status: "changed-and-statically-verified" }, files: expect.arrayContaining([
        expect.objectContaining({ path: "src/ui/app-ui.json" }), expect.objectContaining({ path: "src/ui/fixture.ts" }),
      ]) },
  } });
  const changed = await readFile(modelPath, "utf8");
  expect(changed).not.toBe(original);
  expect(await readFile(sourcePath, "utf8")).toContain("= 2");
  expect((await f.post("/creator-control", { threadId: "fixture", runId, action: "undo" })).ok).toBe(true);
  expect(await readFile(modelPath, "utf8")).toBe(original);
  expect(await readFile(sourcePath, "utf8")).toContain("= 1");
  expect((await f.post("/creator-control", { threadId: "fixture", runId, action: "reapply" })).ok).toBe(true);
  expect(await readFile(modelPath, "utf8")).toBe(changed);
  expect(await readFile(sourcePath, "utf8")).toContain("= 2");
}, 180_000);

test.concurrent("suspends an ACP form, rejects invalid answers, resumes the same prompt and supports abandon", async context => {
  const f = await fixture(context, "domain-read");
  const events = await f.run("ask", "ask");
  expect(events.at(-1)).toMatchObject({ result: { completion: "needs_user_input" } });
  const resume = answerFrom(events, [["blue"], ["sm", "lg"]]);
  const invalid = await f.run("invalid-answer", "ask", { ...resume, answers: { q_0: ["forged"], q_1: ["sm"] } });
  expect(invalid.at(-1)).toMatchObject({ type: "RUN_ERROR", code: "CREATOR_INTERRUPT_ANSWER_INVALID" });
  const invalidOther = await f.run("invalid-other-answer", "ask", { ...resume, answers: { q_0: ["__other__:forged"], q_1: ["sm"] } });
  expect(invalidOther.at(-1)).toMatchObject({ type: "RUN_ERROR", code: "CREATOR_INTERRUPT_ANSWER_INVALID" });
  const continued = await f.run("resume", "ask", resume);
  expect(continued.some(event => event.name === "on_interrupt_resumed")).toBe(true);
  expect(continued.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta).toContain('"prompts":1,"answer":{"action":"accept","content":{"q_0":"blue","q_1":["sm","lg"]}}');
  expect(continued.at(-1)).toMatchObject({ result: { completion: "success" } });

  const otherEvents = await f.run("ask-other", "ask-other");
  expect(otherEvents.at(-1)).toMatchObject({ result: { completion: "needs_user_input" } });
  const otherResume = answerFrom(otherEvents, [["__other__:暗砖红"], ["sm", "__other__:特大号"]]);
  const emptyOther = await f.run("empty-other", "ask-other", { ...otherResume, answers: { q_0: ["__other__:   "], q_1: ["sm"] } });
  expect(emptyOther.at(-1)).toMatchObject({ type: "RUN_ERROR", code: "CREATOR_INTERRUPT_ANSWER_INVALID" });
  const otherContinued = await f.run("resume-other", "ask-other", otherResume);
  expect(otherContinued.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta)
    .toContain('"answer":{"action":"accept","content":{"q_0_other":"暗砖红","q_1":["sm"],"q_1_other":"特大号"}}');
  expect(otherContinued.at(-1)).toMatchObject({ result: { completion: "success" } });

  const next = answerFrom(await f.run("ask-again", "ask"), [["red"], ["sm"]]);
  expect((await f.post("/creator-control", { threadId: "fixture", interruptId: next.interruptId, action: "abandon" })).ok).toBe(true);
  expect(await f.manager.isBusy()).toBe(false);
  const afterAbandon = await f.run("after-abandon", "next");
  expect(afterAbandon.at(-1)).toMatchObject({ result: { completion: "success" } });
  // Abandon cancels only the pending turn; the ACP session and prior turns remain intact.
  expect(afterAbandon.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta).toBe("mock-1:4:next");

  const interrupted = answerFrom(await f.run("ask-before-disconnect", "ask-then-exit"), [["red"], ["sm"]]);
  await disconnectPendingAgent(f);
  expect((await f.run("resume-disconnected-question", "ask", interrupted)).at(-1))
    .toMatchObject({ type: "RUN_ERROR", code: "CREATOR_INTERRUPT_NOT_FOUND" });
  expect((await f.run("after-disconnect", "next")).at(-1)).toMatchObject({ result: { completion: "success" } });
}, 25_000);

test("takeover consent is non-blocking, single-plan and rechecked before Host writes", async context => {
  const f = await fixture(context, "domain-write", true);
  const entry = path.join(f.root, "src/ui/plugins/composer/index.tsx");
  const original = await readFile(entry, "utf8");
  const disconnected = answerFrom(await f.run("propose-disconnected", "takeover-then-exit"), [["approve"]]);
  await disconnectPendingAgent(f);
  expect((await f.run("resume-disconnected-takeover", "takeover", disconnected)).at(-1))
    .toMatchObject({ type: "RUN_ERROR", code: "CREATOR_INTERRUPT_NOT_FOUND" });
  expect(await readFile(entry, "utf8")).toBe(original);
  const proposed = await f.run("propose-stale", "takeover");
  expect(proposed.at(-1), JSON.stringify(proposed)).toMatchObject({ result: { completion: "needs_user_input" } });
  expect(proposed.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta).toMatch(/awaiting_user_confirmation|preparing_user_confirmation/u);
  expect(await readFile(entry, "utf8")).toBe(original);
  await writeFile(entry, original + "// concurrent change\n");
  const stale = await f.run("stale", "takeover", answerFrom(proposed, [["approve"]]));
  expect(stale.at(-1)).toMatchObject({ type: "RUN_ERROR", message: "PLUGIN_SOURCE_PLAN_STALE" });
  expect(await readFile(entry, "utf8")).toContain("// concurrent change");
  const declined = await f.run("declined", "takeover", answerFrom(await f.run("propose-decline", "takeover"), [["decline"]]));
  expect(declined.at(-1)).toMatchObject({ result: { completion: "success", noChangeOutcome: { status: "user_cancelled" }, toolProtocol: { modelCalls: 1 } } });
  const confirmation = answerFrom(await f.run("propose-approved", "takeover"), [["approve"]]);
  const approved = await f.run("approved", "takeover", confirmation);
  // The official Composer snapshot currently introduces style/Portal diagnostics.
  // Keep the successfully applied, undoable takeover and bound follow-up prompts.
  expect(approved.at(-1)).toMatchObject({ result: { completion: "committed_unverified", toolProtocol: { modelCalls: 4 },
    receipt: { transaction: { runId: "propose-approved", undoable: true }, verification: { status: "changed-unverified" } } } });
  expect(approved.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta).toContain('"sessionId":"mock-1"');
  expect(await readFile(entry, "utf8")).toContain("./source/index");
  expect(await readFile(entry, "utf8")).toContain("// concurrent change");
}, 180_000);


test("applies a planned purge and grants new Plugin development only after consent", async context => {
  const f = await fixture(context, "domain-write", true);
  const original = await readFile(path.join(f.root, "src/ui/app-ui.json"), "utf8");
  const proposed = await f.run("propose-purge", "purge");
  expect(proposed.at(-1), JSON.stringify(proposed)).toMatchObject({ result: { completion: "needs_user_input" } });
  expect(await readFile(path.join(f.root, "src/ui/app-ui.json"), "utf8")).toBe(original);
  const purged = await f.run("purge-approved", "purge", answerFrom(proposed, [["purge"]]));
  expect(purged.at(-1), JSON.stringify(purged)).toMatchObject({ result: { completion: "success", receipt: { transaction: { runId: "propose-purge", undoable: true } } } });
  expect(await readFile(path.join(f.root, "src/ui/app-ui.json"), "utf8")).not.toContain('"pluginId": "copy-action"');
  const marker = path.join(f.root, "src/ui/plugins/example-card/marker.ts");
  const development = await f.run("propose-develop", "develop");
  await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
  const developed = await f.run("develop-approved", "develop", answerFrom(development, [["start"]]));
  expect(await readFile(marker, "utf8")).toContain("authorized = true");
  expect(developed.at(-1)).toMatchObject({ result: { completion: "blocked",
    receipt: { pluginDeliveries: [{ pluginId: "example-card", authorization: { status: "authorized" }, delivery: { status: "blocked" } }] } } });
}, 360_000);


test("routes ACP runtime layout inspection through the existing preview observation stream", async context => {
  const f = await fixture(context, "domain-read", true, "static_and_runtime");
  const resp = await f.post("/creator", { threadId: "fixture", runId: "preview", messages: [{ role: "user", content: "observe" }] });
  expect(resp.status).toBe(200);
  const stream = resp.body!.getReader();
  const decoder = new TextDecoder();
  const events: Record<string, unknown>[] = [];
  let buffered = "";
  for (;;) {
    const chunk = await stream.read();
    if (chunk.done) break;
    buffered += decoder.decode(chunk.value, { stream: true });
    const frames = buffered.split("\n\n");
    buffered = frames.pop() ?? "";
    for (const frame of frames) {
      if (!frame.startsWith("data: ")) continue;
      const event: unknown = JSON.parse(frame.slice(6));
      if (!isRecord(event)) continue;
      events.push(event);
      if (event.name === "creator_runtime_observation_requested" && isRecord(event.value)) {
        const response = await f.post("/runtime-diagnostics", {
          threadId: "fixture", observationRequestId: event.value.requestId,
          composition: { appUIModelHash: event.value.currentHash, observedAt: new Date().toISOString(), instances: [], slots: [] },
        });
        expect(response.status, await response.text()).toBe(202);
      }
    }
  }
  const result = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof result !== "string") throw new Error(JSON.stringify(events));
  expect(JSON.parse(result)).toMatchObject({ ok: true, result: { compositionFresh: true, observationRefresh: { status: "received" } } });
  expect(events.at(-1)).toMatchObject({ result: { completion: "success" } });
}, 90_000);

test.for(["controlled", "default"] as const)("%s ACP confirms YST Host edits and composes a sidebar account in one undoable run", { timeout: 120_000 }, async (mode, context) => {
  const scoped = mode === "default";
  const f = await fixture(context, "domain-write", "platform", "static_only",
    scoped ? { CREATOR_RUNTIME_ENGINE: undefined, CREATOR_ACP_BARE: undefined } : {});
  const checkBare = async (id: string) => {
    const events = await f.run(id, "bare-inspect");
    const text = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
    if (typeof text !== "string") throw new Error("Missing bare session report");
    expect(JSON.parse(text)).toMatchObject({ mcpServers: [], fullPrompt: "bare-inspect", additionalDirectories: null });
  };
  if (scoped) await checkBare("before");
  const entry = path.join(f.root, "src/main.tsx");
  const model = path.join(f.root, "src/agent-ui/app-ui.json");
  const originalEntry = await readFile(entry, "utf8");
  const originalModel = await readFile(model, "utf8");
  const request = "独立应用接入一事通登录，侧栏底部显示账号和退出入口";
  const proposed = await f.run("yst-connect", request, undefined, "fixture", scoped ? "yst-login" : undefined);
  expect(proposed.at(-1), JSON.stringify(proposed)).toMatchObject({ result: { completion: "needs_user_input" } });
  expect(await readFile(entry, "utf8")).toBe(originalEntry);
  const approved = await f.run("yst-approved", request, answerFrom(proposed, [["approve"]]));
  expect(approved.at(-1), JSON.stringify(approved.at(-1)) + f.logs.join("\n")).toMatchObject({
    type: "RUN_FINISHED", result: { completion: "success", receipt: { transaction: { runId: "yst-connect", undoable: true } } },
  });
  expect(await readFile(entry, "utf8")).toMatch(/^import ".+bootstrap-callback";/);
  const applied = await readFile(model, "utf8");
  await expectYstScaffoldParity(f.root, true);
  expect(applied.match(/"yst-login"/gu)).toHaveLength(1);
  expect(applied.match(/"auth-account"/gu)).toHaveLength(1);
  expect((await f.post("/creator-control", { threadId: "fixture", runId: "yst-connect", action: "undo" })).ok).toBe(true);
  expect(await readFile(entry, "utf8")).toBe(originalEntry);
  expect(await readFile(model, "utf8")).toBe(originalModel);
  const pluginDirs = await readdir(path.join(f.root, "src/agent-ui/plugins"));
  expect(pluginDirs).not.toContain("yst-login");
  expect(pluginDirs).not.toContain("auth-account");
  if (scoped) await checkBare("after");
});

test("default ACP keeps YST tools read-only and never falls back to native writes without HTTP MCP", async context => {
  const read = await fixture(context, "domain-read", false, "static_only", { CREATOR_ACP_BARE: undefined });
  for (const forwardedProps of [
    { creatorTools: "unknown" },
    { creatorTools: "yst-login", command: { resume: { interruptId: "invalid", answers: {} } } },
  ]) {
    const invalid = await read.post("/creator", { threadId: "fixture", runId: "invalid", messages: [], forwardedProps });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: "CREATOR_RUN_INPUT_INVALID" });
  }
  const events = await read.run("view", "inventory", undefined, "fixture", "yst-login");
  const delta = events.find(event => event.type === "TEXT_MESSAGE_CONTENT")?.delta;
  if (typeof delta !== "string") throw new Error("Missing tool inventory");
  expect(JSON.parse(delta)).toMatchObject({
    firstPrompt: expect.not.stringContaining("creator_connect_yst_login"),
    tools: expect.not.arrayContaining([expect.objectContaining({ name: "connect_yst_login" })]),
  });
  const unsupported = await fixture(context, "domain-write", false, "static_only", {
    CREATOR_ACP_BARE: undefined, MOCK_ACP_NO_HTTP_MCP: "1",
  });
  expect((await unsupported.run("no-mcp", "bare-inspect", undefined, "fixture", "yst-login")).at(-1))
    .toMatchObject({ type: "RUN_ERROR", code: "CREATOR_ACP_HTTP_MCP_UNSUPPORTED" });

  const previewOnly = await fixture(context, "domain-write", "platform", "static_only", {
    CREATOR_RUNTIME_ENGINE: undefined, CREATOR_ACP_BARE: undefined,
  });
  const previewEvents = await previewOnly.run("yst-preview", "预览一事通登录接入差异", undefined, "fixture", "yst-login");
  expect(previewEvents.at(-1), JSON.stringify(previewEvents)).toMatchObject({
    type: "RUN_FINISHED", result: { completion: "success" },
  });
}, 60_000);
