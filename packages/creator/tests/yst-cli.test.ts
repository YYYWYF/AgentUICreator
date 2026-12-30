import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { getAgentUIPluginInstances } from "@za38.03/agent-ui-creator/project/commands";
import { expectYstScaffoldParity, initializeYstHost } from "./support/yst-host.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { createScaffoldPrompter } from "../src/scaffold/prompts.js";
import { zhCN } from "../src/ui/i18n/zh-CN.js";

it("previews safely, requires approval and resolves only the frontend in a combined workspace", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "双端 workspace "));
  const frontend = path.join(root, "frontend");
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  await mkdir(frontend);
  await initializeYstHost(frontend);
  await mkdir(path.join(root, ".agent-ui"));
  await writeFile(path.join(root, ".agent-ui/workspace.json"), JSON.stringify({schemaVersion:1,frontend:{directory:"frontend"},backend:{directory:"backend"}}));
  const entry = path.join(frontend, "src/main.tsx");
  const original = await readFile(entry, "utf8");
  const prompt = createScaffoldPrompter({ interactive: false, messages: zhCN.scaffold });
  const run = (...args: string[]) => runPluginCLI(["add", "yst-login", ...args], { root, prompter: prompt });
  await run("--dry-run");
  await expect(run()).rejects.toThrow("--yes");
  await expect(run("--no-account", "--with-account")).rejects.toThrow("--no-account");
  const confirm = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await runPluginCLI(["add", "yst-login"], { root, prompter: { ...prompt, isInteractive: true, confirm } });
  expect(confirm.mock.calls.map(([item]) => item.initialValue)).toEqual([true, false]);
  expect(await readFile(entry, "utf8")).toBe(original);
  await run("--yes", "--no-account");
  const ids = async () => (await getAgentUIPluginInstances(frontend)).map(item => item.pluginId);
  expect(await ids()).toContain("yst-login");
  expect(await ids()).not.toContain("auth-account");
  await run("--project", "frontend", "--yes", "--with-account");
  await expectYstScaffoldParity(frontend, true);
  await run("--yes");
  expect((await ids()).filter(id => id === "auth-account")).toHaveLength(1);
}, 120000);

it("guards disabled accounts, non-standard sidebars and backend-only workspaces", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "YST CLI 边界 "));
  t.onTestFinished(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  const backendOnly = path.join(root, "backend-only");
  await mkdir(path.join(backendOnly, ".agent-ui"), { recursive: true });
  await writeFile(path.join(backendOnly, ".agent-ui/workspace.json"), JSON.stringify({ schemaVersion: 1, frontend: null, backend: { directory: "." } }));
  const prompt = createScaffoldPrompter({ interactive: false, messages: zhCN.scaffold });
  await expect(runPluginCLI(["add", "yst-login"], { root: backendOnly, prompter: prompt })).rejects.toThrow("--project");

  const disabledHost = path.join(root, "disabled-account");
  await mkdir(disabledHost);
  await initializeYstHost(disabledHost);
  const disabledModelPath = path.join(disabledHost, "src/agent-ui/app-ui.json");
  const disabledModel = JSON.parse(await readFile(disabledModelPath, "utf8")) as {
    root: { children: { child: { children: { plugins: { id: string; pluginId: string; enabled: boolean }[] }[] } }[] };
  };
  disabledModel.root.children[0]!.child.children[0]!.plugins.push({ id: "auth-account-main", pluginId: "auth-account", enabled: false });
  await writeFile(disabledModelPath, JSON.stringify(disabledModel, null, 2) + "\n");
  const disabledEntry = path.join(disabledHost, "src/main.tsx");
  const originalDisabledEntry = await readFile(disabledEntry, "utf8");
  await expect(runPluginCLI(["add", "yst-login", "--with-account", "--yes"], { root: disabledHost, prompter: prompt }))
    .rejects.toThrow("YST_ACCOUNT_REVIEW_REQUIRED");
  await expect(runPluginCLI(["add", "yst-login", "--yes"], { root: disabledHost, prompter: prompt }))
    .rejects.toThrow("YST_ACCOUNT_REVIEW_REQUIRED");
  expect(await readFile(disabledEntry, "utf8")).toBe(originalDisabledEntry);

  const customLayoutHost = path.join(root, "custom-sidebar");
  await mkdir(customLayoutHost);
  await initializeYstHost(customLayoutHost);
  const customModelPath = path.join(customLayoutHost, "src/agent-ui/app-ui.json");
  const customModel = JSON.parse(await readFile(customModelPath, "utf8")) as {
    root: { children: { child: { children: unknown[]; sizes?: unknown[] } }[] };
  };
  customModel.root.children[0]!.child.children.push({ type: "slot", plugins: [] });
  customModel.root.children[0]!.child.sizes?.push("max-content");
  await writeFile(customModelPath, JSON.stringify(customModel, null, 2) + "\n");
  const customEntry = path.join(customLayoutHost, "src/main.tsx");
  const originalCustomEntry = await readFile(customEntry, "utf8");
  await expect(runPluginCLI(["add", "yst-login", "--dry-run"], { root: customLayoutHost, prompter: prompt }))
    .rejects.toThrow("YST_ACCOUNT_PLACEMENT_REQUIRED");
  await expect(runPluginCLI(["add", "yst-login", "--yes"], { root: customLayoutHost, prompter: prompt }))
    .rejects.toThrow("YST_ACCOUNT_PLACEMENT_REQUIRED");
  expect(await readFile(customEntry, "utf8")).toBe(originalCustomEntry);

  const stdout: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  const confirm = vi.fn().mockResolvedValueOnce(false);
  await runPluginCLI(["add", "yst-login"], { root: customLayoutHost, prompter: { ...prompt, isInteractive: true, confirm } });
  expect(stdout.join("")).toContain(zhCN.scaffold.ystPlacementLoginOnly);
  expect(confirm).toHaveBeenCalledOnce();
  expect(await readFile(customEntry, "utf8")).toBe(originalCustomEntry);

  await runPluginCLI(["add", "yst-login", "--no-account", "--yes"], { root: customLayoutHost, prompter: prompt });
  const installed = (await getAgentUIPluginInstances(customLayoutHost)).map(item => item.pluginId);
  expect(installed).toContain("yst-login");
  expect(installed).not.toContain("auth-account");
}, 120000);
