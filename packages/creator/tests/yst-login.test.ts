import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ystLoginGuidance } from "../src/agent/yst-guidance.js";
import { expect, it, vi } from "vitest";
import { expectYstScaffoldParity, initializeYstHost } from "./support/yst-host.js";
import { addAgentUIPlugin, getAgentUIPluginInstances } from "@za38.03/agent-ui-creator/project/commands";
import { RunActivity, restoreTransaction } from "../src/agent/activity.js";
import { createCreatorToolHandlers, type ConfirmCreatorTool, type ToolContext } from "../src/agent/tool-handlers.js";
import { CreatorValidation } from "../src/agent/validation.js";
import { exposedAcpToolNames } from "../src/agent/acp/mcpServer.js";
import { prepareCompositionApplications } from "../src/agent/plugin-applications.js";
import { isNoChangeEvidenceCurrent } from "../src/agent/outcome.js";
import { planYstHost } from "../src/agent/yst-login.js";

const pkg = fileURLToPath(new URL("../", import.meta.url));
it("confirms a bounded Host plan, rejects stale approval and supports undo and repeat", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "一事通 Host "));
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  await initializeYstHost(root);
  const entry = path.join(root, "src/main.tsx");
  const original = await readFile(entry, "utf8");
  vi.spyOn(CreatorValidation.prototype, "ensureBaseline").mockResolvedValue({
    staticErrors: new Set(), typeErrors: new Set(),
    typeCheck: { command: "typecheck", status: "passed", exitCode: 0, output: "", truncated: false, revision: 0 },
  });
  const signal = new AbortController().signal;
  const activity = new RunActivity(root, "yst-test", signal);
  async function tool(confirm: ConfirmCreatorTool) {
    const context: ToolContext = { root, threadId: "yst", skills: path.join(pkg, "skills"), contracts: path.join(pkg, "contracts/creator"),
      signal, readOnly: false, userMessage: "接入一事通", groups: new Set(), authorizedPlugins: new Set(),
      diagnostics: new Map(), verificationMode: "static_only", activity };
    const handlers = await createCreatorToolHandlers(context, { confirm });
    expect(exposedAcpToolNames(handlers, context).has("connect_yst_login")).toBe(true);
    expect(exposedAcpToolNames(handlers, { ...context, readOnly: true }).has("connect_yst_login")).toBe(false);
    return { login: handlers.get("connect_yst_login")!, context };
  }
  const decline = await tool(async (_name, steps, apply) => apply({ [steps[0]!.id]: ["decline"] }));
  await expect(prepareCompositionApplications(decline.context, {
    operations: [{ type: "insert_plugin", target: { type: "application" }, plugin: { pluginId: "yst-login" } }],
  })).rejects.toThrow("YST_HOST_CONNECTION_REQUIRED");
  await expect(addAgentUIPlugin(root, "yst-login", "stale")).rejects.toThrow("PLUGIN_COMMAND_STALE");
  expect(await decline.login.invoke({ preview: false })).toMatchObject({ status: "declined" });
  expect(await readFile(entry, "utf8")).toBe(original);
  const stale = await tool(async (_name, steps, apply) => {
    await writeFile(entry, original + "\n");
    return apply({ [steps[0]!.id]: ["approve"] });
  });
  await expect(stale.login.invoke({ preview: false })).rejects.toThrow("YST_PLAN_STALE");
  await writeFile(entry, original);
  const approve = await tool(async (_name, steps, apply) => apply({ [steps[0]!.id]: ["approve"] }));
  expect(await approve.login.invoke({ preview: true })).toMatchObject({ applicationPlugins: ["yst-login"] });
  expect(await approve.login.invoke({ preview: false })).toMatchObject({ status: "applied" });
  await expectYstScaffoldParity(root, false);
  const receipt = await activity.persist();
  expect(receipt.transaction.changedPaths[0]).toBe("vite.config.ts");
  expect((await getAgentUIPluginInstances(root)).filter(item => item.pluginId === "yst-login")).toHaveLength(1);
  expect(await planYstHost(root)).toEqual([]);
  expect(await approve.login.invoke({ preview: false })).toMatchObject({ changed: false, edits: [], create: [], applicationPlugins: [] });
  await restoreTransaction(root, "yst-test", "undo");
  expect(await readFile(entry, "utf8")).toBe(original);
  await expect(approve.login.invoke({ preview: true })).resolves.toMatchObject({ applicationPlugins: ["yst-login"] });
  await restoreTransaction(root, "yst-test", "reapply");
  expect(await readFile(entry, "utf8")).toMatch(/^import ".+bootstrap-callback";/);
}, 120000);

it("refuses to overwrite custom Host authentication", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "yst custom "));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".agent-ui"));
  await writeFile(path.join(root, ".agent-ui/project.json"), '{"sourceRoot":"src/agent-ui"}');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "index.html"), '<script type="module" src="/src/main.tsx"></script>');
  await writeFile(path.join(root, "src/main.tsx"), "createRoot(root);\r\n");
  await writeFile(path.join(root, "src/AgentMount.tsx"), "<Agent user={existing} />");
  await expect(planYstHost(root)).rejects.toThrow("YST_HOST_AUTH_REVIEW_REQUIRED");
  await writeFile(path.join(root, "src/AgentMount.tsx"), "<Agent {...options} />");
  await expect(planYstHost(root)).rejects.toThrow("YST_HOST_AUTH_REVIEW_REQUIRED");
  await writeFile(path.join(root, "index.html"), '<script src="/analytics.js"></script><script src="/src/main.tsx"></script>');
  await expect(planYstHost(root)).rejects.toThrow("YST_IMPORT_ORDER_REVIEW_REQUIRED");
});

it("preserves concurrent edits to existing and newly created files during YST rollback", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "yst conflict "));
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  await initializeYstHost(root);
  const entry = path.join(root, "src/main.tsx");
  const originalEntry = await readFile(entry, "utf8");
  const definition = "src/agent-ui/plugins/yst-login/definition.ts";
  const edits = new Map<string, string>();
  vi.spyOn(CreatorValidation.prototype, "ensureBaseline").mockResolvedValue({
    staticErrors: new Set(), typeErrors: new Set(),
    typeCheck: { command: "typecheck", status: "passed", exitCode: 0, output: "", truncated: false, revision: 0 },
  });
  const signal = new AbortController().signal;
  const activity = new RunActivity(root, "yst-conflict", signal);
  const change = async (name: string) => {
    const target = path.join(root, name);
    const edited = (await readFile(target, "utf8")) + "\n// concurrent edit\n";
    await writeFile(target, edited);
    edits.set(name, edited);
  };
  // Change the generated file before Creator even observes the Operator's result.
  const observe = activity.observeOperatorChanges.bind(activity);
  vi.spyOn(activity, "observeOperatorChanges").mockImplementationOnce(async (before, result) => {
    await change(definition);
    await change("vite.config.ts");
    await observe(before, result);
  });
  const handlers = await createCreatorToolHandlers({
    root, threadId: "yst", skills: path.join(pkg, "skills"), contracts: path.join(pkg, "contracts/creator"),
    signal, readOnly: false, userMessage: "接入一事通", groups: new Set(), authorizedPlugins: new Set(),
    diagnostics: new Map(), verificationMode: "static_only", activity,
  }, { confirm: async (_name, steps, apply) => apply({ [steps[0]!.id]: ["approve"] }) });
  await expect(handlers.get("connect_yst_login")!.invoke({ preview: false })).rejects.toMatchObject({
    code: "CREATOR_RUN_FILE_CHANGED_EXTERNALLY", message: expect.stringContaining("vite.config.ts"),
  });
  expect(edits.size).toBe(2);
  expect(await readFile(entry, "utf8")).toBe(originalEntry);
  await expect(readFile(path.join(root, "src/agent-ui/plugins/yst-login/index.tsx"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  for (const [name, content] of edits) {
    await expect.soft(readFile(path.join(root, name), "utf8")).resolves.toBe(content);
  }
  expect(activity.unrecoverablePaths).toEqual(new Set(edits.keys()));
  const receipt = await activity.persist();
  expect(receipt.transaction.undoable).toBe(false);
  expect(receipt.transaction.conflicts.map(item => item.path).sort()).toEqual([...edits.keys()].sort());
  expect(JSON.stringify(receipt.files)).not.toContain("// concurrent edit");
}, 120000);

it("accepts leading comments before bootstrap-callback and rolls back partial writes on late failure", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "yst rollback "));
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  await initializeYstHost(root);
  const entry = path.join(root, "src/main.tsx");
  const vite = path.join(root, "vite.config.ts");
  const model = path.join(root, "src/agent-ui/app-ui.json");
  const originalEntry = await readFile(entry, "utf8");
  const originalVite = await readFile(vite, "utf8");
  const originalModel = await readFile(model, "utf8");

  vi.spyOn(CreatorValidation.prototype, "ensureBaseline").mockResolvedValue({
    staticErrors: new Set(), typeErrors: new Set(),
    typeCheck: { command: "typecheck", status: "passed", exitCode: 0, output: "", truncated: false, revision: 0 },
  });
  const signal = new AbortController().signal;
  const activity = new RunActivity(root, "yst-rollback", signal);
  const observe = activity.observations.observe.bind(activity.observations);
  let tampered = false;
  vi.spyOn(activity.observations, "observe").mockImplementation(async file => {
    const result = await observe(file);
    if (!tampered && file === "src/main.tsx") {
      tampered = true;
      await writeFile(model, originalModel + "\n");
    }
    return result;
  });
  const context: ToolContext = { root, threadId: "yst", skills: path.join(pkg, "skills"), contracts: path.join(pkg, "contracts/creator"),
    signal, readOnly: false, userMessage: "接入一事通", groups: new Set(), authorizedPlugins: new Set(),
    diagnostics: new Map(), verificationMode: "static_only", activity };
  const handlers = await createCreatorToolHandlers(context, {
    confirm: async (_name, steps, apply) => apply({ [steps[0]!.id]: ["approve"] }),
  });
  await expect(handlers.get("connect_yst_login")!.invoke({ preview: false })).rejects.toThrow("PLUGIN_COMMAND_STALE");
  expect(await readFile(vite, "utf8")).toBe(originalVite);
  expect(await readFile(entry, "utf8")).toBe(originalEntry);
  await expect(readFile(path.join(root, "src/agent-ui/plugins/yst-login/definition.ts"), "utf8")).rejects.toThrow();

  await writeFile(model, originalModel);
  expect(await handlers.get("connect_yst_login")!.invoke({ preview: false })).toMatchObject({ status: "applied" });
  const withComment = "// Host entry comment\n" + (await readFile(entry, "utf8"));
  await writeFile(entry, withComment);
  expect(await planYstHost(root)).toEqual([]);
  // One large asset disables full project fingerprinting. The Host still needs a fresh check.
  await writeFile(path.join(root, "asset.dat"), "x".repeat(1_000_001));
  const repeated: unknown = JSON.parse(await handlers.get("connect_yst_login")!.run({ preview: false }, true));
  expect(repeated).toMatchObject({ ok: true, result: { changed: false } });
  const outcome = context.noChangeOutcome;
  expect(outcome).toMatchObject({ toolName: "connect_yst_login", status: "already_current" });
  expect(await isNoChangeEvidenceCurrent(context, outcome!)).toBe(true);
  await writeFile(entry, originalEntry);
  expect(await isNoChangeEvidenceCurrent(context, outcome!)).toBe(false);
}, 120000);

it("scopes YST guidance to explicitly selected writable turns and the active tool namespace", () => {
  for (const name of ["connect_yst_login", "creator_connect_yst_login"] as const) {
    expect(ystLoginGuidance(false, false, name)).toBe("");
    expect(ystLoginGuidance(true, true, name)).toBe("");
    expect(ystLoginGuidance(true, false, name)).toContain(name + "（preview=true）");
    expect(ystLoginGuidance(true, false, name)).toContain("account=true");
  }
});
