import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { initializeAgentUIProject } from "@za38.03/agent-ui-creator/bootstrap";
import { createAgentUIInitializationHost } from "@za38.03/agent-ui-creator/project/dev";
import { getAgentUIPluginInstances } from "@za38.03/agent-ui-creator/project/commands";
import { RunActivity, restoreTransaction } from "../src/agent/activity.js";
import { createCreatorToolHandlers, type ConfirmCreatorTool, type ToolContext } from "../src/agent/tool-handlers.js";
import { CreatorValidation } from "../src/agent/validation.js";
import { exposedAcpToolNames } from "../src/agent/acp/mcpServer.js";
import { planYstHost } from "../src/agent/yst-login.js";

const pkg = fileURLToPath(new URL("../", import.meta.url));
async function fixture(root: string) {
  await cp(path.join(pkg, "templates/agent-ui-host"), root, { recursive: true });
  const host = path.resolve(pkg, "../../examples/creator-host-sandbox");
  await cp(path.join(host, "package.json"), path.join(root, "package.json"));
  await symlink(path.join(host, "node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '6.0'\n");
  await initializeAgentUIProject({ projectRoot: root, mode: "platform", sourceRoot: "src/agent-ui" }, createAgentUIInitializationHost());
}

it("confirms a bounded Host plan, rejects stale approval and supports undo and repeat", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "一事通 Host "));
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  await fixture(root);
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
    return handlers.get("connect_yst_login")!;
  }
  const decline = await tool(async (_name, steps, apply) => apply({ [steps[0]!.id]: ["decline"] }));
  expect(await decline.invoke({ preview: false })).toMatchObject({ status: "declined" });
  expect(await readFile(entry, "utf8")).toBe(original);
  const stale = await tool(async (_name, steps, apply) => {
    await writeFile(entry, original + "\n");
    return apply({ [steps[0]!.id]: ["approve"] });
  });
  await expect(stale.invoke({ preview: false })).rejects.toThrow("YST_PLAN_STALE");
  await writeFile(entry, original);
  const approve = await tool(async (_name, steps, apply) => apply({ [steps[0]!.id]: ["approve"] }));
  expect(await approve.invoke({ preview: true })).toMatchObject({ applicationPlugins: ["yst-login"] });
  expect(await approve.invoke({ preview: false })).toMatchObject({ status: "applied" });
  await activity.persist();
  expect((await getAgentUIPluginInstances(root)).filter(item => item.pluginId === "yst-login")).toHaveLength(1);
  expect(await planYstHost(root)).toEqual([]);
  expect(await approve.invoke({ preview: false })).toMatchObject({ edits: [], create: [], applicationPlugins: [] });
  await restoreTransaction(root, "yst-test", "undo");
  expect(await readFile(entry, "utf8")).toBe(original);
  await restoreTransaction(root, "yst-test", "reapply");
  expect(await readFile(entry, "utf8")).toMatch(/^import ".+bootstrap-callback";/);
}, 120000);

it("refuses to overwrite custom Host authentication", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "yst custom "));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".agent-ui"));
  await writeFile(path.join(root, ".agent-ui/project.json"), '{"sourceRoot":"src/agent-ui"}');
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src/main.tsx"), "createRoot(root);\r\n");
  await writeFile(path.join(root, "src/AgentMount.tsx"), "<Agent user={existing} />");
  await expect(planYstHost(root)).rejects.toThrow("YST_HOST_AUTH_REVIEW_REQUIRED");
  await writeFile(path.join(root, "index.html"), '<script src="/analytics.js"></script><script src="/src/main.tsx"></script>');
  await expect(planYstHost(root)).rejects.toThrow("YST_IMPORT_ORDER_REVIEW_REQUIRED");
});
