import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { initializeYstHost } from "./support/yst-host.js";
import { addAgentUIPlugin, getAgentUIPluginInstances } from "@za38.03/agent-ui-creator/project/commands";
import { RunActivity, restoreTransaction } from "../src/agent/activity.js";
import { createCreatorToolHandlers, type ConfirmCreatorTool, type ToolContext } from "../src/agent/tool-handlers.js";
import { CreatorValidation } from "../src/agent/validation.js";
import { exposedAcpToolNames } from "../src/agent/acp/mcpServer.js";
import { prepareCompositionApplications } from "../src/agent/plugin-applications.js";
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
