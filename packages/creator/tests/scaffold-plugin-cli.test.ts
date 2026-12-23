import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exportBusinessPlugin, planBusinessPluginInstall, type BusinessPluginSource } from "@za38.03/agent-ui-creator/project/dev";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { backendReply } from "./backend-plugin-fixture.js";
import { readBusinessPluginArchive } from "../src/scaffold/plugin-archive.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import type { PythonEnvironment } from "../src/scaffold/python-environment.js";

const execute = promisify(execFile);
const bin = fileURLToPath(new URL("../dist/za38-cli.js", import.meta.url));
const host = fileURLToPath(new URL("../../../examples/creator-assistant-host/", import.meta.url));

const sourceFiles = {
  "manifest.json": JSON.stringify({
    id: "test-action", name: "Test action", description: "Test composer action", version: "2.3.4-beta.1",
    capabilities: ["conversation-composer-leading-action"],
    authoring: {
      intents: ["test"],
      defaultPlacement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" },
    },
  }),
  "definition.ts": [
    'import { parseUIPluginManifest } from "@za38.03/agent-ui-plugins/contracts";',
    'import manifest from "./manifest.json" with { type: "json" };',
    'import { Component } from "./ui/action.js";',
    "export default { manifest: parseUIPluginManifest(manifest), Component };",
  ].join("\n"),
  "ui/action.ts": "export function Component() { return null; }",
};

async function copyHost(root: string) {
  for (const file of ["src", ".agent-ui", "package.json", "tsconfig.json"]) {
    await cp(path.join(host, file), path.join(root, file), { recursive: true });
  }
  await symlink(path.join(host, "node_modules"), path.join(root, "node_modules"),
    process.platform === "win32" ? "junction" : "dir");
}

const plugin = "src/agent-ui/plugins/test-action";

function source(overrides: Record<string, unknown> = {}, slot = "leadingActions"): BusinessPluginSource {
  const placement = { type: "plugin_slot", parentPluginId: "composer", slot } as const;
  const files = new Map(Object.entries(sourceFiles).map(([file, value]) => [file, strToU8(value)]));
  files.set("manifest.json", strToU8(JSON.stringify({
    ...JSON.parse(sourceFiles["manifest.json"]), authoring: { intents: ["test"], defaultPlacement: placement }, ...overrides,
  })));
  return { pluginId: "test-action", placement, files };
}

async function withHost(run: (root: string, directory: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "za38 预览 "));
  try {
    await copyHost(root);
    await run(root, path.join(root, plugin));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

it("checks local locale imports before rewriting shared resources", () => withHost(async (root, directory) => {
  await mkdir(directory);
  await writeFile(path.join(directory, "manifest.json"), sourceFiles["manifest.json"]);
  await writeFile(path.join(directory, "definition.ts"), sourceFiles["definition.ts"]);
  await mkdir(path.join(directory, "ui"));
  await writeFile(path.join(directory, "ui/action.ts"), 'import "../locales/missing.json";\n' + sourceFiles["ui/action.ts"]);
  await expect(runPluginCLI(["pack", "test-action", "--id", "demo.locale"], { root }))
    .rejects.toThrow("BUSINESS_PLUGIN_LOCALE_INVALID");
}));

it("rejects incompatible destinations and existing plugins before writing", () => withHost(async (root, directory) => {
  const plan = (input: BusinessPluginSource) => planBusinessPluginInstall(root, input);
  await expect(plan(source({}, "unknownSlot"))).rejects.toThrow(/does not declare/);
  await expect(plan(source({ capabilities: ["other"] }))).rejects.toThrow(/incompatible/);
  await expect(plan(source({ requiresRenderScope: true }))).rejects.toThrow(/renderer mode/);
  await expect(plan(source({ capabilities: ["conversation-composer-submit-action"] }, "submitAction")))
    .rejects.toThrow(/already contains/);
  const layout = path.join(root, "src/agent-ui/app-ui.json");
  const before = await readFile(layout, "utf8");
  await writeFile(layout, before.replace("add-attachment-action", "test-action"));
  await expect(plan(source())).rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
  expect(existsSync(directory)).toBe(false);
  await writeFile(layout, before);
  const pending = await plan(source());
  await mkdir(directory);
  await writeFile(path.join(directory, "local.txt"), "keep");
  await expect(plan(source())).rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
  await expect(pending.apply()).rejects.toThrow();
  expect(await readFile(path.join(directory, "local.txt"), "utf8")).toBe("keep");
}));

it("enforces the same source requirements during export and install", () => withHost(async (root, directory) => {
  const missingDefinition = source();
  missingDefinition.files.delete("definition.ts");
  const invalid = [
    source({ capabilities: ["headless"] }), source({ data: { messageUI: true } }),
    source({ application: { gate: { service: "test.gate" } } }),
    { ...source({ id: "Test.Action" }), pluginId: "Test.Action" }, missingDefinition,
  ];
  for (const input of invalid) {
    await expect(planBusinessPluginInstall(root, input)).rejects.toThrow();
    const dir = path.join(path.dirname(directory), input.pluginId);
    await mkdir(path.join(dir, "ui"), { recursive: true });
    for (const [file, contents] of input.files) await writeFile(path.join(dir, file), contents);
    await expect(exportBusinessPlugin(root, input.pluginId)).rejects.toThrow();
    await rm(dir, { recursive: true });
  }
  await mkdir(directory);
  await writeFile(path.join(directory, "manifest.json"), sourceFiles["manifest.json"]);
  await writeFile(path.join(directory, "definition.ts"), sourceFiles["definition.ts"]);
  await cp(directory, directory + "-alias", { recursive: true });
  await expect(exportBusinessPlugin(root, "test-action")).rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
  const outside = path.join(root, "outside-plugin");
  await cp(directory, outside, { recursive: true });
  await rm(directory, { recursive: true });
  await rm(directory + "-alias", { recursive: true });
  await symlink(outside, directory, process.platform === "win32" ? "junction" : "dir");
  await expect(exportBusinessPlugin(root, "test-action")).rejects.toThrow("BUSINESS_PLUGIN_SLOT_SOURCE_REQUIRED");
}));

it("rejects a changed preview and cleans up failed writes and placement before retry", () => withHost(async (root, directory) => {
  const layout = path.join(root, "src/agent-ui/app-ui.json");
  const before = await readFile(layout, "utf8");
  const stale = await planBusinessPluginInstall(root, source());
  const updated = before.replace('"pluginId": "add-attachment-action"', '"pluginId": "add-attachment-action", "enabled": false');
  expect(updated).not.toBe(before);
  await writeFile(layout, updated);
  await expect(stale.apply()).rejects.toThrow("BUSINESS_PLUGIN_LAYOUT_CHANGED");
  expect(await readFile(layout, "utf8")).toBe(updated);
  expect(existsSync(directory)).toBe(false);
  await writeFile(layout, before);

  const failedWrite = source();
  failedWrite.files.set("definition.ts/collision.ts", strToU8("invalid"));
  const invalid = source();
  invalid.files.set("definition.ts", strToU8("export const invalid = 1;"));
  for (const input of [failedWrite, invalid]) {
    const plan = await planBusinessPluginInstall(root, input);
    if (input === invalid) {
      await expect(plan.apply()).rejects.toMatchObject({ details: { reason: "plugin-definition-unavailable" } });
    } else {
      await expect(plan.apply()).rejects.toMatchObject({ code: "EEXIST" });
    }
    expect(existsSync(directory)).toBe(false);
    expect(await readFile(layout, "utf8")).toBe(before);
  }
  await (await planBusinessPluginInstall(root, source())).apply();
  expect(await readFile(layout, "utf8")).toContain("test-action");
}), 60_000);

it("packs an existing plugin and installs it after the attachment in a fresh project", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 插件 "));
  try {
    const author = path.join(root, "author");
    const consumer = path.join(root, "consumer");
    const zip = path.join("..", "custom-name.zip");
    await Promise.all([copyHost(author), copyHost(consumer)]);
    await mkdir(path.join(author, plugin, "ui"), { recursive: true });
    for (const [file, contents] of Object.entries(sourceFiles)) {
      await writeFile(path.join(author, plugin, file), contents);
    }
    const read = (file: string) => readFile(path.join(consumer, "src/agent-ui", file), "utf8");
    const before = await read("app-ui.json");
    const registry = await read("plugins/registry.generated.ts");
    const revision = await read("composition-revision.generated.json");
    const dependencies = await readFile(path.join(consumer, "package.json"));
    const pack = [bin, "plugin", "pack", "test-action", "--id", "team.business"];
    const packed = await execute(process.execPath, pack, { cwd: author });
    const defaultName = "team.business-2.3.4-beta.1.zip";
    expect(packed.stdout).toContain("Test action 2.3.4-beta.1");
    expect(packed.stdout).toContain(defaultName);
    const defaultEntries = unzipSync(await readFile(path.join(author, defaultName)));

    await execute(process.execPath, [...pack, "--out", zip], { cwd: author });
    expect(await readFile(path.join(author, "src/agent-ui/app-ui.json"), "utf8")).toBe(before);
    const entries = unzipSync(await readFile(path.join(author, zip)));
    expect(entries).toEqual(defaultEntries);
    const files = Object.keys(sourceFiles).sort();
    expect(Object.keys(entries).sort()).toEqual([
      "frontend/composition.json", "frontend/dependencies.json", "frontend/manifest.json",
      ...files.map(file => `frontend/plugins/test-action/${file}`), "plugin.json",
    ]);

    function install(answer: string) {
      const run = execute(process.execPath, [bin, "plugin", "install", zip], { cwd: consumer });
      run.child.stdin?.end(answer + "\n");
      return run;
    }
    const preview = await install("n");
    expect(preview.stdout).toContain(plugin);
    expect(preview.stdout).toContain("composer → leadingActions");
    expect(preview.stdout).toContain("add-attachment-action");
    expect(existsSync(path.join(consumer, plugin))).toBe(false);
    expect(await read("app-ui.json")).toBe(before);
    expect(await read("plugins/registry.generated.ts")).toBe(registry);
    expect(await read("composition-revision.generated.json")).toBe(revision);

    expect((await install("y")).stdout).toContain("已安装 test-action");
    for (const file of files) {
      expect(await readFile(path.join(consumer, plugin, file))).toEqual(await readFile(path.join(author, plugin, file)));
    }
    const layout = await read("app-ui.json");
    expect(layout.match(/"pluginId": "test-action"/gu)).toHaveLength(1);
    expect(layout).toMatch(/"leadingActions": \[\s*\{\s*"pluginId": "add-attachment-action"\s*\},\s*\{[^}]*"pluginId": "test-action"/u);
    expect(await read("plugins/registry.generated.ts")).toContain("./test-action/definition");
    expect(await read("composition-revision.generated.json")).not.toBe(revision);
    expect(await readFile(path.join(consumer, "package.json"))).toEqual(dependencies);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it("reports a clear definition error on failed CLI install, cleans up, and succeeds on retry", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 重试 "));
  try {
    const author = path.join(root, "author");
    const consumer = path.join(root, "consumer");
    await Promise.all([copyHost(author), copyHost(consumer)]);
    await mkdir(path.join(author, plugin, "ui"), { recursive: true });
    for (const [file, contents] of Object.entries(sourceFiles)) {
      await writeFile(path.join(author, plugin, file), contents);
    }
    const read = (file: string) => readFile(path.join(consumer, "src/agent-ui", file), "utf8");
    const before = await read("app-ui.json");
    const registry = await read("plugins/registry.generated.ts");
    const revision = await read("composition-revision.generated.json");

    const brokenDefinitions = [
      { zip: "../broken-empty.zip", locale: "zh-CN", expected: /无法解析插件定义[\s\S]*\[plugin-definition-unavailable\]/u,
        source: "export const invalid = 1;" },
      { zip: "../broken-named.zip", locale: "en-US", expected: /Could not resolve the plugin definition[\s\S]*\[plugin-definition-unavailable\]/u,
        source: sourceFiles["definition.ts"].replace("export default", "export const plugin =") },
    ];
    await execute(process.execPath, [bin, "plugin", "pack", "test-action", "--id", "team.business", "--out", "../fixed.zip"], { cwd: author });
    const valid = unzipSync(await readFile(path.join(root, "fixed.zip")));
    for (const item of brokenDefinitions) {
      await writeFile(path.join(author, plugin, "definition.ts"), item.source);
      await expect(exportBusinessPlugin(author, "test-action")).rejects.toThrow("BUSINESS_PLUGIN_INVALID_SOURCE");
      // A package from a different producer may still contain a broken entry.
      await writeFile(path.join(author, item.zip), zipSync({
        ...valid, "frontend/plugins/test-action/definition.ts": strToU8(item.source),
      }));
      const run = execute(process.execPath, [bin, "plugin", "install", item.zip, "--locale", item.locale], { cwd: consumer });
      run.child.stdin?.end("y\n");
      await expect(run).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(item.expected) });
      expect(existsSync(path.join(consumer, plugin))).toBe(false);
      expect(await read("app-ui.json")).toBe(before);
      expect(await read("plugins/registry.generated.ts")).toBe(registry);
      expect(await read("composition-revision.generated.json")).toBe(revision);
    }


    const retry = execute(process.execPath, [bin, "plugin", "install", "../fixed.zip"], { cwd: consumer });
    retry.child.stdin?.end("y\n");
    expect((await retry).stdout).toContain("已安装 test-action");
    expect(existsSync(path.join(consumer, plugin, "definition.ts"))).toBe(true);
    expect(await read("app-ui.json")).toContain('"pluginId": "test-action"');
    expect(await read("plugins/registry.generated.ts")).toContain("./test-action/definition");
    expect(await read("composition-revision.generated.json")).not.toBe(revision);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it("plans both sides, confirms once and applies the frontend only after a positive backend receipt", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 联合 "));
  try {
    const author = path.join(root, "author");
    const target = path.join(root, "frontend");
    const backend = path.join(root, "backend");
    await Promise.all([copyHost(author), copyHost(target), mkdir(backend), mkdir(path.join(root, ".agent-ui"))]);
    await writeFile(path.join(root, ".agent-ui/workspace.json"), JSON.stringify({
      schemaVersion: 1, frontend: { directory: "frontend" }, backend: { directory: "backend" },
    }));
    await mkdir(path.join(author, plugin, "ui"), { recursive: true });
    for (const [file, contents] of Object.entries(sourceFiles)) await writeFile(path.join(author, plugin, file), contents);
    const bytes = zipSync({ "agent.txt": strToU8("fixture") });
    await writeFile(path.join(author, "agent.zip"), bytes);
    const inspectPython = vi.fn(async (): Promise<PythonEnvironment> => ({
      status: "ready", installation: { command: "python", executable: "selected", args: [], version: [3, 12, 0] },
    }));
    const pack = ["pack", "test-action", "--id", "team.business"];
    await runPluginCLI(pack, { root: author, inspectPython });
    await runPluginCLI([...pack, "--backend-archive", "agent.zip", "--out", "../combined.zip"], { root: author, inspectPython });
    const cancel = vi.fn(async () => false);
    await runPluginCLI(["install", "author/team.business-2.3.4-beta.1.zip"], { root, inspectPython, confirm: cancel });
    expect(inspectPython).not.toHaveBeenCalled();
    const layout = path.join(target, "src/agent-ui/app-ui.json");
    const before = await readFile(layout, "utf8");
    const install = ["install", "combined.zip"];
    await expect(execute(process.execPath, [bin, "plugin", ...install], {
      cwd: root, env: { ...process.env, ZA38_PYTHON: path.join(root, "missing") },
    })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("BUSINESS_PLUGIN_PYTHON_REQUIRED") });
    const load = vi.fn(async (args: string[], cwd: string) => {
      expect(args[6]).toBe(cwd);
      expect(new Uint8Array(await readFile(args[4]!))).toEqual(bytes);
      expect(existsSync(path.join(target, plugin))).toBe(false);
      expect(await readFile(layout, "utf8")).toBe(before);
      return backendReply(args, cwd);
    });
    const confirm = vi.fn(async () => true);
    const ctx = {
      root, inspectPython, probePackage: async () => ({ status: "ready" as const, version: "0.1.15" }), confirm,
      execute: (_: string, args: string[], cwd: string) => args[3] === "install" ? load(args, cwd) : backendReply(args, cwd),
    };
    await expect(runPluginCLI(["install", "../combined.zip"], { ...ctx, root: target })).rejects.toThrow("TARGET_REQUIRED");
    expect(confirm).not.toHaveBeenCalled();
    await runPluginCLI(install, { ...ctx, confirm: cancel });
    expect(load).not.toHaveBeenCalled();
    load.mockResolvedValueOnce({ code: 2, stdout: "", stderr: "plugin_exists: conflict" })
      .mockResolvedValueOnce({ code: 1, stdout: "no receipt", stderr: "" })
      .mockRejectedValueOnce(new Error("exit 1"));
    for (const code of ["BACKEND_FAILED", "BACKEND_UNKNOWN", "BACKEND_UNKNOWN"]) {
      await expect(runPluginCLI(install, ctx)).rejects.toThrow(code);
      expect(existsSync(path.join(target, plugin))).toBe(false);
      expect(await readFile(layout, "utf8")).toBe(before);
      expect(existsSync(path.dirname(load.mock.lastCall![0][4]!))).toBe(false);
      if (code === "BACKEND_UNKNOWN") {
        await expect(runPluginCLI(install, ctx)).rejects.toThrow("BACKEND_REVIEW");
        // Simulate manual verification of the unchanged fixture before the next independent attempt.
        await rm(path.join(backend, ".za38/local/installations/project-crm.pending.json"));
      }
    }
    // A concurrent frontend edit invalidates only the frontend step. The receipt survives.
    load.mockImplementationOnce(async (args, cwd) => {
      await writeFile(layout, before + " ");
      return backendReply(args, cwd);
    });
    await expect(runPluginCLI(install, ctx)).rejects.toThrow();
    expect(existsSync(path.join(target, plugin))).toBe(false);
    await writeFile(layout, before);
    confirm.mockClear();
    inspectPython.mockClear();
    const backendFile = path.join(backend, "plugin/crm/plugin.yaml");
    const originalManifest = await readFile(backendFile);
    await expect(runPluginCLI(install, { ...ctx, confirm: async () => {
      await rm(backendFile);
      return true;
    } })).rejects.toThrow("BACKEND_REVIEW");
    expect(existsSync(path.join(target, plugin))).toBe(false);
    expect(await readFile(layout, "utf8")).toBe(before);
    await writeFile(backendFile, originalManifest);
    await runPluginCLI(install, ctx);
    expect(inspectPython).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledTimes(4);
    expect(await readFile(layout, "utf8")).toContain('"pluginId": "test-action"');
    expect(existsSync(path.join(target, plugin, "definition.ts"))).toBe(true);
    const installed = await readFile(layout, "utf8");
    inspectPython.mockClear();
    await runPluginCLI(install, ctx);
    expect(confirm).toHaveBeenCalledOnce();
    expect(await readFile(layout, "utf8")).toBe(installed);
    const advisor = path.join(root, "apps/投顾 前端");
    await copyHost(advisor);
    await runPluginCLI([...install, "--frontend-project", "./apps/投顾 前端"], ctx);
    expect(await readFile(path.join(advisor, "src/agent-ui/app-ui.json"), "utf8")).toContain('"pluginId": "test-action"');
    const record = JSON.parse(await readFile(path.join(root, ".za38/plugins/team.business.json"), "utf8"));
    expect(Object.keys(record.frontend).sort()).toEqual(["apps/投顾 前端", "frontend"]);
    expect(record.frontend["apps/投顾 前端"].backendTarget).toBe("backend");
    expect(record.frontend.frontend.backendTarget).toBe("backend");
    expect(Object.keys(record.backend)).toEqual(["backend"]);
    expect(inspectPython).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(4);

    // A frontend-only choice on a combined archive needs no backend command or Python.
    const partial = path.join(root, "partial");
    await copyHost(partial);
    const scoped = { ...ctx, root: partial };
    const args = ["install", "../combined.zip"];
    await runPluginCLI([...args, "--scope", "frontend"], scoped);
    const partialRecord = async () => JSON.parse(await readFile(path.join(partial, ".za38/plugins/team.business.json"), "utf8"));
    expect((await partialRecord()).backend).toEqual({});
    expect(inspectPython).not.toHaveBeenCalled();
    await mkdir(path.join(partial, "agent"));
    const frontendOnly = (await partialRecord()).frontend;
    load.mockImplementationOnce(backendReply);
    await runPluginCLI([...args, "--scope", "backend", "--backend-project", "agent"], scoped);
    expect((await partialRecord()).frontend).toEqual(frontendOnly);
    expect((await partialRecord()).backend.agent.status).toBe("installed");

    // Invalid frontend targets and frontend version conflicts fail before probing Python.
    inspectPython.mockClear();
    await expect(runPluginCLI([...install, "--frontend-project", "missing-app"], ctx))
      .rejects.toThrow("BUSINESS_PLUGIN_TARGET_REQUIRED");
    expect(inspectPython).not.toHaveBeenCalled();
    await mkdir(path.join(root, "backend-v2"));
    const recordPath = path.join(root, ".za38/plugins/team.business.json");
    const savedRecord = await readFile(recordPath, "utf8");
    const bumped = JSON.parse(savedRecord) as { frontend: Record<string, { version: string }> };
    bumped.frontend.frontend!.version = "9.9.9";
    await writeFile(recordPath, JSON.stringify(bumped));
    await expect(runPluginCLI([...install, "--backend-project", "backend-v2"], ctx))
      .rejects.toThrow("BUSINESS_PLUGIN_VERSION_CONFLICT");
    expect(inspectPython).not.toHaveBeenCalled();
    await writeFile(recordPath, savedRecord);
    await runPluginCLI([...args, "--backend-project", "./agent"], scoped);
    expect((await partialRecord()).frontend["."].backendTarget).toBe("agent");
    expect(load).toHaveBeenCalledTimes(5);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it("creates, saves two definitions, revises the selection and installs from the built CLI", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 向导 "));
  try {
    const author = path.join(root, "author");
    const target = path.join(root, "target");
    await Promise.all([copyHost(author), copyHost(target)]);
    function cli(cwd: string, args: string[], answers: string[] = []) {
      const run = execute(process.execPath, [bin, "plugin", ...args], { cwd, timeout: 30_000 });
      run.child.stdin?.end(answers.join("\n") + "\n");
      return run;
    }
    const layout = "src/agent-ui/app-ui.json";
    const before = await readFile(path.join(author, layout), "utf8");
    await expect(cli(author, ["create"])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("za38 plugin create frontend") });
    await expect(cli(author, ["create", "my-view", "--template", "view"])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("za38 plugin create frontend"),
    });
    await expect(cli(author, ["create", "frontend", "my-service", "--template", "service", "--with-locales"])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("BUSINESS_PLUGIN_TEMPLATE_INVALID"),
    });
    await expect(cli(author, ["pack", "--with-locales"])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("za38 plugin create frontend"),
    });
    const cancelCreate = await cli(author, ["create", "frontend"], ["cancelled-view", "1", "", "n"]);
    expect(cancelCreate.stdout).toContain("已取消操作");
    expect(cancelCreate.stdout).not.toContain("已取消安装");
    await cli(author, ["create", "frontend", "--with-locales"], ["my-action", "2", "", "y"]);
    await cli(author, ["create", "frontend", "my-view", "--template", "view"]);
    expect(existsSync(path.join(author, "src/agent-ui/plugins/my-action/locales/zh-CN.json"))).toBe(true);
    expect(existsSync(path.join(author, "src/agent-ui/plugins/my-view/locales"))).toBe(false);
    expect(await readFile(path.join(author, layout), "utf8")).toBe(before);
    await cli(author, ["pack", "my-view", "--id", "demo.non-interactive", "--out", "non-interactive.zip"]);
    expect(readBusinessPluginArchive(await readFile(path.join(author, "non-interactive.zip"))).source?.placement).toEqual({ type: "none" });
    await expect(cli(author, ["pack"], ["2", "1", "non-interactive.zip", "demo.empty", "", "1.0.0", "demo"]))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("BUSINESS_PLUGIN_DEFINITION_INVALID") });
    const packaged = await cli(author, ["pack"], ["1", "1", "demo.action", "操作", "", "业务团队", "", "y", "y"]);
    expect(packaged.stdout).toContain("composer → leadingActions");
    const definition = (id: string) => readFile(path.join(author, ".za38/packaging", id + ".json"), "utf8");
    expect(JSON.parse(await definition("demo.action")).publisher.name).toBe("业务团队");
    await cli(author, ["pack"], ["0", "1", "2", "demo.view", "", "", "", "none", "y", "y"]);
    const saved = await definition("demo.view");
    expect(JSON.parse(saved).frontend.placement.type).toBe("none");
    await cli(author, ["pack"], ["1", "", "2", "", "", "1.0.1", "", "none", "y", "y"]);
    expect(JSON.parse(await definition("demo.action")).frontend.plugins[0].id).toBe("my-view");
    expect(await definition("demo.view")).toBe(saved);
    const install = (name: string) => cli(target, ["install", path.join(author, name)], ["y"]);
    const viewInstall = await install("demo.view-1.0.0.zip");
    expect(viewInstall.stdout).toContain("仅安装源码");
    expect(viewInstall.stdout).not.toContain("zh-CN");
    expect(await readFile(path.join(target, layout), "utf8")).toBe(before);
    expect((await install("demo.action-1.0.0.zip")).stdout).toContain("zh-CN");
    expect(await readFile(path.join(target, layout), "utf8")).toContain('"pluginId": "my-action"');
    expect(await readFile(path.join(author, layout), "utf8")).toBe(before);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it("uses the declared slot first, extracts a disabled instance and honors a custom slot without editing the manifest", () =>
  withHost(async (author, directory) => {
    await mkdir(path.join(directory, "ui"), { recursive: true });
    for (const [file, value] of Object.entries(sourceFiles)) await writeFile(path.join(directory, file), value);
    const layout = path.join(author, "src/agent-ui/app-ui.json");
    const baseline = await readFile(layout, "utf8");
    const draft = baseline.replace('"leadingActions": [', '"trailingActions": [{"pluginId":"test-action","enabled":false}], "leadingActions": [');
    expect(draft).not.toBe(baseline);
    await writeFile(layout, draft);
    const declared = await exportBusinessPlugin(author, "test-action");
    expect(declared.origin).toBe("declared");
    expect(declared.composition.instances[0]!.placement).toMatchObject({ slot: "leadingActions" });
    const file = path.join(directory, "manifest.json");
    const manifest = JSON.parse(sourceFiles["manifest.json"]);
    delete manifest.authoring.defaultPlacement;
    await writeFile(file, JSON.stringify(manifest));
    const inferred = await exportBusinessPlugin(author, "test-action");
    expect(inferred.origin).toBe("layout");
    expect(inferred.composition.instances[0]!.placement).toMatchObject({ slot: "trailingActions" });
    await writeFile(layout, baseline);
    const pack = ["pack", "test-action", "--id", "team.action", "--placement"];
    await expect(runPluginCLI([...pack, "composer.submitAction"], { root: author })).rejects.toThrow("推荐位置");
    await runPluginCLI([...pack, "composer.trailingActions"], { root: author });
    await withHost(async (target, installed) => {
      await runPluginCLI(["install", path.join(author, "team.action-2.3.4-beta.1.zip")], { root: target, confirm: async () => true });
      const after = await readFile(path.join(target, "src/agent-ui/app-ui.json"), "utf8");
      expect(after).toMatch(/"trailingActions": \[[^\]]*"pluginId": "test-action"/u);
      expect(await readFile(path.join(installed, "manifest.json"), "utf8")).toBe(JSON.stringify(manifest));
    });
  }), 60_000);

it("restores a saved sibling placement on reuse and localizes sibling labels", () =>
  withHost(async author => {
    const cli = (args: string[], answers: string[]) => {
      const run = execute(process.execPath, [bin, "plugin", ...args], { cwd: author, timeout: 30_000 });
      run.child.stdin?.end(answers.join("\n") + "\n");
      return run;
    };
    await cli(["create", "frontend", "my-card", "--template", "view"], []);
    const layoutPath = path.join(author, "src/agent-ui/app-ui.json");
    const model = JSON.parse(await readFile(layoutPath, "utf8")) as {
      root: {
        children: [
          { children: Array<{ plugins: Array<{ id?: string; pluginId: string }> }> },
          { children: Array<{ child: { plugins: Array<{ id?: string; pluginId: string }> } }> },
        ];
      };
    };
    // Place two instances in layout slots so choosePlacement presents numbered sibling candidates.
    model.root.children[0].children[0]!.plugins.push({ id: "my-card-a", pluginId: "my-card" });
    model.root.children[1].children[0]!.child.plugins.push({ id: "my-card-b", pluginId: "my-card" });
    await writeFile(layoutPath, JSON.stringify(model, null, 2));

    const first = await cli(["pack"], ["1", "1", "demo.card", "卡片", "1.0.0", "demo", "2", "y", "y"]);
    expect(first.stdout).toContain("同级位置");
    expect(first.stdout).toContain("位于之后");
    const firstArchive = readBusinessPluginArchive(await readFile(path.join(author, "demo.card-1.0.0.zip")));
    expect(firstArchive.source?.placement).toEqual({ type: "sibling", anchorPluginId: "conversation-surface", relation: "after" });

    // Reuse saved definition and press Enter at placement prompt; sibling placement must be preserved.
    const second = await cli(["pack"], ["1", "", "", "", "", "1.0.1", "", "", "y", "y"]);
    expect(second.stdout).toContain("同级位置");
    const secondArchive = readBusinessPluginArchive(await readFile(path.join(author, "demo.card-1.0.1.zip")));
    expect(secondArchive.source?.placement).toEqual({ type: "sibling", anchorPluginId: "conversation-surface", relation: "after" });
    const saved = JSON.parse(await readFile(path.join(author, ".za38/packaging/demo.card.json"), "utf8"));
    expect(saved.frontend.placement).toEqual({ type: "sibling", anchorPluginId: "conversation-surface", relation: "after" });

    // Temporarily removing the other candidate must not erase the explicit selection.
    const siblings = model.root.children[0].children[0]!.plugins;
    const removed = siblings.pop()!;
    await writeFile(layoutPath, JSON.stringify(model));
    await cli(["pack"], ["1", "", "", "", "", "1.0.2", "", "", "y", "y"]);
    siblings.push(removed);
    await writeFile(layoutPath, JSON.stringify(model));
    await cli(["pack"], ["1", "", "", "", "", "1.0.3", "", "", "y", "y"]);
    const restored = readBusinessPluginArchive(await readFile(path.join(author, "demo.card-1.0.3.zip")));
    expect(restored.source?.placement).toEqual(firstArchive.source?.placement);
  }), 60_000);

it("keeps manual, moved, disabled and deleted instances until explicitly restored", () => withHost(async (root, directory) => {
  const author = path.join(root, "author");
  await copyHost(author);
  await mkdir(path.join(author, plugin, "ui"), { recursive: true });
  for (const [file, contents] of Object.entries(sourceFiles)) await writeFile(path.join(author, plugin, file), contents);
  await runPluginCLI(["pack", "test-action", "--id", "demo.layout", "--out", "../plugin.zip"], { root: author });
  const confirm = vi.fn(async () => true);
  const install = (...args: string[]) => runPluginCLI(["install", "plugin.zip", ...args], { root, confirm });
  const file = path.join(root, "src/agent-ui/app-ui.json");
  const record = async () => JSON.parse(await readFile(path.join(root, ".za38/plugins/demo.layout.json"), "utf8")).frontend["."];
  const before = await readFile(file, "utf8");
  await install("--install-only");
  expect((await record()).plugins[0].layoutStatus).toBe("notPlaced");
  const model = JSON.parse(before);
  const slots = model.root.children[1].children[0].child.plugins[0].slots.composer[0].slots;
  slots.leadingActions.unshift({ pluginId: "test-action", id: "manual", enabled: false });
  await writeFile(file, JSON.stringify(model));
  await install();
  expect((await record()).plugins[0].layoutStatus).toBe("placed");
  expect(await readFile(file, "utf8")).toBe(JSON.stringify(model));
  slots.trailingActions = [slots.leadingActions.shift(), { pluginId: "test-action", id: "manual-2" }];
  await writeFile(file, JSON.stringify(model));
  confirm.mockClear();
  await install("--restore", "test-action");
  expect(await readFile(file, "utf8")).toBe(JSON.stringify(model));
  await writeFile(file, before);
  await install();
  expect(confirm).not.toHaveBeenCalled();
  expect(await readFile(file, "utf8")).toBe(before);
  await install("--restore", "test-action");
  expect(confirm).toHaveBeenCalledOnce();
  expect((await readFile(file, "utf8")).match(/"pluginId": "test-action"/gu)).toHaveLength(1);
  expect(await readFile(path.join(directory, "definition.ts"), "utf8")).toBe(sourceFiles["definition.ts"]);

  // A plugin packed without a recommended placement should suggest --placement rather than --restore.
  await runPluginCLI(["pack", "test-action", "--id", "demo.manual", "--placement", "none", "--out", "../manual.zip"], { root: author });
  const manualRoot = path.join(root, "manual-host");
  await copyHost(manualRoot);
  await runPluginCLI(["install", "../manual.zip"], { root: manualRoot, confirm: async () => true });
  let previewOutput = "";
  const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    previewOutput += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  });
  try {
    await runPluginCLI(["install", "../manual.zip"], { root: manualRoot, confirm: async () => true });
  } finally {
    writeSpy.mockRestore();
  }
  expect(previewOutput).toContain("--placement");
  expect(previewOutput).not.toContain("--restore test-action");
}), 90_000);

it("checks npm ranges and adapter exports before sharing across publishers", () => withHost(async root => {
  const author = path.join(root, "author");
  await copyHost(author);
  const build = async (id: string, range: string) => {
    const file = path.join(author, "package.json");
    const pkg = JSON.parse(await readFile(file, "utf8"));
    pkg.dependencies["lucide-react"] = range;
    await writeFile(file, JSON.stringify(pkg));
    await runPluginCLI(["pack", "npm-button", "--id", id, "--out", "../" + id + ".zip"], { root: author });
  };
  const install = (id: string) => runPluginCLI(["install", id + ".zip"], { root, confirm: async () => true });
  const dir = "src/agent-ui/plugins/npm-button";
  await mkdir(path.join(author, dir), { recursive: true });
  await writeFile(path.join(author, dir, "manifest.json"), sourceFiles["manifest.json"].replace("test-action", "npm-button"));
  await writeFile(path.join(author, dir, "definition.ts"), sourceFiles["definition.ts"].replace(
    'import { Component } from "./ui/action.js";', 'import { Circle as Component } from "lucide-react";'));
  await build("team-a.button", "^1");
  await install("team-a.button");
  await build("team-b.button", ">=1 <2");
  await install("team-b.button");
  const ref = JSON.parse(await readFile(path.join(root, ".za38/plugins/team-b.button.json"), "utf8")).frontend["."].plugins[0];
  expect(ref.sharedFrom).toBe("team-a.button");
  expect(ref.dependencies).toEqual([{ name: "lucide-react", range: ">=1 <2" }]);
  await build("team-c.button", "^2");
  await expect(install("team-c.button")).rejects.toThrow("DEPENDENCY_CONFLICT");
  const definition = path.join(author, dir, "definition.ts");
  await writeFile(definition, (await readFile(definition, "utf8")).replace("Circle", "Square"));
  await build("team-d.button", "^1");
  await expect(install("team-d.button")).rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
  expect(await readFile(path.join(root, dir, "definition.ts"), "utf8")).toContain("Circle");
}), 90_000);

it("releases 1.0.1 without replacing 1.0.0 or saving unconfirmed defaults, then installs both independently", () =>
  withHost(async author => {
    const cli = (args: string[], answers: string[] = []) => {
      const run = execute(process.execPath, [bin, "plugin", ...args], { cwd: author, timeout: 30_000 });
      run.child.stdin?.end(answers.join("\n") + "\n");
      return run;
    };
    const first = path.join(author, "demo.expert-1.0.0.zip");
    const second = path.join(author, "demo.expert-1.0.1.zip");
    const file = path.join(author, ".za38/packaging/demo.expert.json");
    const create = (id: string) => cli(["create", "frontend", id, "--template", "action"]);
    await create("expert-trigger");
    await cli(["pack"], ["1", "1", "demo.expert", "Experts", "1.0.0", "Team", "", "y", "y"]);
    const original = await readFile(first);
    const definition = await readFile(file);
    await create("expert-recommend");
    await create("fund-query");
    const answers = ["1", "", "2,1", "2", "", "", "1.0.1", "", "", ""];
    await cli(["pack"], [...answers, "n"]);
    expect(existsSync(second)).toBe(false);
    const { stdout } = await cli(["pack"], [...answers, "y", "n"]);
    expect(stdout).toContain("1.0.0 → 1.0.1");
    expect(stdout).toMatch(/expert-recommend.*新增.*可选/u);
    expect(await readFile(file)).toEqual(definition);
    expect(await readFile(first)).toEqual(original);
    const next = await readFile(second);
    const archive = readBusinessPluginArchive(next);
    expect(archive.plugins.map(item => [item.id, item.required])).toEqual([["expert-trigger", true], ["expert-recommend", false]]);
    await expect(cli(["pack"], [...answers, "y", "y"])).rejects.toMatchObject({ stderr: expect.stringContaining("OUTPUT_EXISTS") });
    expect(await readFile(second)).toEqual(next);
    expect(await readFile(file)).toEqual(definition);
    for (const [dir, zip] of [["old", first], ["new", second]] as const) {
      const root = path.join(author, dir);
      await copyHost(root);
      await runPluginCLI(["install", zip], { root, confirm: async () => true });
      const layout = await readFile(path.join(root, "src/agent-ui/app-ui.json"), "utf8");
      expect(layout).toContain("expert-trigger");
      expect(layout.includes("expert-recommend")).toBe(dir === "new");
      expect(layout).not.toContain("fund-query");
      const receipt = path.join(root, ".za38/plugins/demo.expert.json");
      const record = await readFile(receipt);
      const local = path.join(root, "src/agent-ui/plugins/expert-trigger/definition.ts");
      const customized = await readFile(local, "utf8") + "\n// Local customization\n";
      await writeFile(local, customized);
      const confirm = vi.fn(async () => true);
      await expect(runPluginCLI(["install", dir === "old" ? second : first], { root, confirm }))
        .rejects.toThrow(dir === "old" ? /demo\.expert.*old.*1\.0\.0 → 1\.0\.1.*VERSION_CONFLICT/su
          : /demo\.expert.*new.*1\.0\.1 → 1\.0\.0.*VERSION_CONFLICT/su);
      await expect(runPluginCLI(["install", zip], { root, confirm })).rejects.toThrow(/expert-trigger.*CONFLICT/su);
      expect(confirm).not.toHaveBeenCalled();
      expect(await readFile(receipt)).toEqual(record);
      expect(await readFile(local, "utf8")).toBe(customized);
      expect(await readFile(path.join(root, "src/agent-ui/app-ui.json"), "utf8")).toBe(layout);
    }
    const partial = path.join(author, "partial");
    await copyHost(partial);
    await runPluginCLI(["install", second, "--select", "none"], { root: partial, confirm: async () => true });
    const filePath = path.join(partial, "src/agent-ui/plugins/expert-trigger/definition.ts");
    const originalFile = await readFile(filePath, "utf8");
    await writeFile(filePath, originalFile + "\n// Keep this\n");
    const supplement = () => runPluginCLI(["install", second, "--select", "expert-recommend"], {
      root: partial, confirm: async () => true,
    });
    await expect(supplement()).rejects.toThrow("CONFLICT");
    expect(await readFile(filePath, "utf8")).toContain("Keep this");
    const added = path.join(partial, "src/agent-ui/plugins/expert-recommend/definition.ts");
    expect(existsSync(added)).toBe(false);
    await writeFile(filePath, originalFile);
    await supplement();
    expect(existsSync(added)).toBe(true);
    expect(await readFile(filePath, "utf8")).toBe(originalFile);
    // Same outer version, but the delivery no longer describes the installed selection.
    const confirmed = vi.fn(async () => true);
    const recordPath = path.join(partial, ".za38/plugins/demo.expert.json");
    const installed = await readFile(recordPath);
    for (const bytes of [original, next]) {
      const entries = unzipSync(bytes);
      const metadata = JSON.parse(strFromU8(entries["plugin.json"]!)) as { version: string };
      metadata.version = "1.0.1";
      entries["plugin.json"] = strToU8(JSON.stringify(metadata));
      if (bytes === next) {
        const manifest = JSON.parse(strFromU8(entries["frontend/manifest.json"]!)) as { plugins: { required: boolean }[] };
        manifest.plugins[1]!.required = true;
        entries["frontend/manifest.json"] = strToU8(JSON.stringify(manifest));
      }
      const repack = path.join(author, "same-version.zip");
      await writeFile(repack, zipSync(entries));
      await expect(runPluginCLI(["install", repack], { root: partial, confirm: confirmed }))
        .rejects.toThrow(/expert-recommend.*RELEASE_CHANGED/su);
    }
    expect(confirmed).not.toHaveBeenCalled();
    expect(await readFile(recordPath)).toEqual(installed);
  }), 120_000);

async function recoveryArchive(root: string, directory: string) {
  await mkdir(path.join(directory, "ui"), { recursive: true });
  for (const [file, contents] of Object.entries(sourceFiles)) await writeFile(path.join(directory, file), contents);
  await runPluginCLI(["pack", "test-action", "--id", "team.resume", "--out", "resume.zip"], { root });
  await rm(directory, { recursive: true });
  return ["install", "resume.zip"];
}

it.each(["dependencies", "prepared", "committed", "cleanup", "registry"])("resumes %s without repeating committed effects", phase =>
  withHost(async (root, directory) => {
    const args = await recoveryArchive(root, directory);
    if (phase === "registry") args.push("--install-only");
    const layout = path.join(root, "src/agent-ui/app-ui.json");
    const before = await readFile(layout);
    const record = path.join(root, ".za38/plugins/team.resume.json");
    const ctx = { root, confirm: async () => true };
    await expect(runPluginCLI(args, { ...ctx, checkpoint: async point => {
      if (point === (phase === "registry" ? "committed" : phase)) throw new Error("interrupted");
    } })).rejects.toThrow("interrupted");
    const stopped = await readFile(layout);
    expect(existsSync(record)).toBe(phase === "cleanup");
    await runPluginCLI(args, { root, confirm: async () => false });
    expect(await readFile(layout)).toEqual(stopped);
    const checkpoint = vi.fn(async () => {});
    await runPluginCLI(args, { ...ctx, checkpoint });
    if (phase === "committed" || phase === "registry" || phase === "cleanup") {
      expect(checkpoint).not.toHaveBeenCalled();
      expect(await readFile(layout)).toEqual(stopped);
    }
    expect(existsSync(record)).toBe(true);
    expect(await readdir(path.join(root, ".za38/local/installations"))).toEqual([]);
    if (phase === "registry") expect(await readFile(layout)).toEqual(before);
    else expect((await readFile(layout, "utf8")).match(/"pluginId": "test-action"/gu)).toHaveLength(1);
  }), 90000);

it("preserves edits made during confirmation and refuses unrelated recovery", () => withHost(async (root, directory) => {
  const args = await recoveryArchive(root, directory);
  for (const name of ["package.json", "yarn.lock", "src/agent-ui/plugins/registry.generated.ts", "src/agent-ui/composition-revision.generated.json"]) {
    const file = path.join(root, name);
    const original = existsSync(file) ? await readFile(file, "utf8") : undefined;
    await expect(runPluginCLI(args, { root, confirm: async () => {
      await writeFile(file, (original ?? "") + " ");
      return true;
    } })).rejects.toThrow("CHANGED");
    expect(existsSync(directory)).toBe(false);
    expect(await readFile(file, "utf8")).toBe((original ?? "") + " ");
    if (original === undefined) await rm(file);
    else await writeFile(file, original);
  }
  const ctx = { root, confirm: async () => true };
  await expect(runPluginCLI(args, { ...ctx, checkpoint: async phase => {
    if (phase === "committed") throw new Error("interrupted");
  } })).rejects.toThrow("interrupted");
  const model = path.join(root, "src/agent-ui/app-ui.json");
  const edited = await readFile(model, "utf8") + " ";
  await writeFile(model, edited);
  await expect(runPluginCLI(args, ctx)).rejects.toThrow("RECOVERY_REQUIRED");
  expect(await readFile(model, "utf8")).toBe(edited);
  expect(existsSync(path.join(root, ".za38/plugins/team.resume.json"))).toBe(false);
}), 90000);

it.each(["journal", "before", "after"])("resumes a source publication interrupted at %s", phase => withHost(async (root, directory) => {
  const args = await recoveryArchive(root, directory);
  const entry = new URL("../dist/scaffold/plugin-cli.js", import.meta.url).href;
  // Exit at the filesystem boundary, before control returns to the installer's progress callback.
  const child = `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    const target = path.resolve(process.argv[2]);
    const { link, rename } = fs;
    fs.rename = async (from, to) => {
      if (process.argv[3] === "journal" && to.endsWith(".pending.json")) {
        const task = JSON.parse(await fs.readFile(from, "utf8"));
        if (task.created.some(item => item.relative.endsWith("/definition.ts"))) process.exit(42);
      }
      await rename(from, to);
    };
    fs.link = async (from, to) => {
      if (to === target && process.argv[3] === "before") process.exit(42);
      await link(from, to);
      if (to === target) process.exit(42);
    };
    syncBuiltinESMExports();
    const { runPluginCLI } = await import(process.argv[1]);
    await runPluginCLI(process.argv.slice(4), { confirm: async () => true });
  `;
  const command = ["--input-type=module", "-e", child, entry, plugin + "/definition.ts", phase, ...args];
  await expect(execute(process.execPath, command, { cwd: root })).rejects.toMatchObject({ code: 42 });
  const file = path.join(directory, "definition.ts");
  expect(existsSync(file)).toBe(phase === "after");
  const ctx = { root, confirm: async () => true };
  if (phase === "before") {
    // A competing creation with the same bytes still has a different identity.
    await writeFile(file, sourceFiles["definition.ts"]);
    await expect(runPluginCLI(args, ctx)).rejects.toThrow("RECOVERY_REQUIRED");
    expect(await readFile(file, "utf8")).toBe(sourceFiles["definition.ts"]);
    await rm(file);
  }
  const record = path.join(root, ".za38/plugins/team.resume.json");
  expect(existsSync(record)).toBe(false);
  await runPluginCLI(args, ctx);
  expect(await readFile(file, "utf8")).toBe(sourceFiles["definition.ts"]);
  expect(existsSync(record)).toBe(true);
  const layout = await readFile(path.join(root, "src/agent-ui/app-ui.json"), "utf8");
  expect(layout.match(/"pluginId": "test-action"/gu)).toHaveLength(1);
  expect(await readdir(path.join(root, ".za38/local/installations"))).toEqual([]);
  expect((await readdir(path.join(root, ".agent-ui/creator/control"))).filter(name => name.startsWith("business-"))).toEqual([]);
}), 90000);

it("recovers a child process exit between source files and protects an intervening edit", () => withHost(async (root, directory) => {
  const args = await recoveryArchive(root, directory);
  const entry = new URL("../dist/scaffold/plugin-cli.js", import.meta.url).href;
  const child = [
    "const { runPluginCLI } = await import(process.argv[1]);",
    "let count = 0;",
    "await runPluginCLI(process.argv.slice(2), { confirm: async () => true,",
    "  checkpoint: async phase => { if (phase === 'sources' && ++count === 2) process.exit(42); } });",
  ].join("\n");
  await expect(execute(process.execPath, ["--input-type=module", "-e", child, entry, ...args], { cwd: root })).rejects.toMatchObject({ code: 42 });
  const file = path.join(directory, (await readdir(directory))[0]!);
  const bytes = await readFile(file);
  await writeFile(file, "edited");
  const ctx = { root, confirm: async () => true };
  await expect(runPluginCLI(args, ctx)).rejects.toThrow("RECOVERY_REQUIRED");
  expect(await readFile(file, "utf8")).toBe("edited");
  await writeFile(file, bytes);
  const untracked = path.join(directory, "untracked.ts");
  await writeFile(untracked, "keep");
  await expect(runPluginCLI(args, ctx)).rejects.toThrow("RECOVERY_REQUIRED");
  expect(await readFile(untracked, "utf8")).toBe("keep");
  expect(await readFile(file)).toEqual(bytes);
  await rm(untracked);
  await runPluginCLI(args, ctx);
  expect(existsSync(path.join(root, ".za38/plugins/team.resume.json"))).toBe(true);
}), 90000);

it("checks real dependency state after an interrupted manager without replaying a completed command", () =>
  withHost(async (root, directory) => {
    const args = await recoveryArchive(root, directory);
    const zip = path.join(root, "resume.zip");
    const entries = unzipSync(await readFile(zip));
    entries["frontend/dependencies.json"] = strToU8(JSON.stringify({ dependencies: [{ name: "react", range: "^19" }] }));
    await writeFile(zip, zipSync(entries));
    const file = path.join(root, "package.json");
    const original = await readFile(file);
    const manifest = JSON.parse(original.toString()) as { dependencies: Record<string, string> };
    delete manifest.dependencies.react;
    await writeFile(file, JSON.stringify(manifest));
    const runPackages = vi.fn(async () => {
      const folder = path.join(root, ".za38/local/installations");
      const task = JSON.parse(await readFile(path.join(folder, (await readdir(folder))[0]!), "utf8")) as { backup: Record<string, string> };
      expect(task.backup["package.json"]).toBe((await readFile(file)).toString("base64"));
      await writeFile(file, original);
      throw new Error("interrupted manager");
    });
    const ctx = { root, confirm: async () => true, runPackages };
    await expect(runPluginCLI(args, ctx)).rejects.toThrow("interrupted manager");
    await runPluginCLI(args, ctx);
    expect(runPackages).toHaveBeenCalledOnce();
    expect(existsSync(path.join(root, ".za38/plugins/team.resume.json"))).toBe(true);
  }), 90000);

it("holds back a combined frontend until every selected private Agent has a verified receipt", () =>
  withHost(async (root, directory) => {
    await recoveryArchive(root, directory);
    const archive = unzipSync(await readFile(path.join(root, "resume.zip")));
    const metadata = JSON.parse(strFromU8(archive["plugin.json"]!)) as Record<string, unknown>;
    archive["plugin.json"] = strToU8(JSON.stringify({ ...metadata, backend: { archive: "backend/agent.zip" } }));
    archive["backend/agent.zip"] = zipSync({ "agent.txt": strToU8("private") });
    await writeFile(path.join(root, "combined.zip"), zipSync(archive));
    for (const agent of ["one", "two"]) await mkdir(path.join(root, "backend", agent, "tool"), { recursive: true });
    const args = ["install", "combined.zip", "--backend-project", "backend", "--backend-all-agents"];
    const saved: string[] = [];
    const ctx = {
      root, confirm: async () => true,
      inspectPython: async (): Promise<PythonEnvironment> => ({
        status: "ready", installation: { command: "python", executable: "python", args: [], version: [3, 12, 4] },
      }),
      probePackage: async () => ({ status: "ready" as const, version: "0.1.15" }),
      execute: async (_: string, argv: string[], cwd: string) => {
        const target = (scope: string) => path.join(cwd, scope, "plugin", "crm");
        const common = { name: "crm", version: "0.1.0" };
        if (argv[3] === "list") return { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, plugins: saved.map(scope => ({
          ...common, scope, path: target(scope), dir_name: "crm", valid: true, title: null, error: null, assets: [], shadowed_by: [],
        })) }) };
        const reply = await backendReply(argv, cwd);
        if (argv[3] !== "install") return reply;
        const batch = argv.includes("--all-agents");
        const scope = batch ? "one" : argv[argv.indexOf("--agent") + 1]!;
        expect(existsSync(directory)).toBe(false);
        await mkdir(target(scope), { recursive: true });
        saved.push(scope);
        const single = { ...JSON.parse(reply.stdout) as Record<string, unknown>, target: target(scope) };
        return { code: batch ? 1 : 0, stderr: "", stdout: JSON.stringify(batch ? {
          ...common, source: argv[4], ok: false, results: [single],
          failures: [{ scope: "two", code: "backup_failed", exit_code: 1, message: "busy" }],
        } : single) };
      },
    };
    await expect(runPluginCLI(args, ctx)).rejects.toThrow("PARTIAL");
    expect(existsSync(directory)).toBe(false);
    await runPluginCLI(args, ctx);
    expect(saved).toEqual(["one", "two"]);
    expect(existsSync(path.join(directory, "definition.ts"))).toBe(true);
    const record = JSON.parse(await readFile(path.join(root, ".za38/plugins/team.resume.json"), "utf8")) as { frontend: Record<string, unknown> };
    expect(record.frontend["."]).toMatchObject({ backendTarget: "backend", backendAgents: ["one", "two"] });
  }), 90000);

it("merges and preserves frontend backendAgents across sequential private and project installs and resumes committed updates", () =>
  withHost(async (root, directory) => {
    await recoveryArchive(root, directory);
    const archive = unzipSync(await readFile(path.join(root, "resume.zip")));
    const metadata = JSON.parse(strFromU8(archive["plugin.json"]!)) as Record<string, unknown>;
    archive["plugin.json"] = strToU8(JSON.stringify({ ...metadata, backend: { archive: "backend/agent.zip" } }));
    archive["backend/agent.zip"] = zipSync({ "agent.txt": strToU8("private") });
    await writeFile(path.join(root, "combined.zip"), zipSync(archive));
    for (const agent of ["one", "two"]) await mkdir(path.join(root, "backend", agent, "tool"), { recursive: true });
    const saved = new Set<string>();
    const ctx = {
      root, confirm: async () => true,
      inspectPython: async (): Promise<PythonEnvironment> => ({
        status: "ready", installation: { command: "python", executable: "python", args: [], version: [3, 12, 4] },
      }),
      probePackage: async () => ({ status: "ready" as const, version: "0.1.15" }),
      execute: async (_: string, argv: string[], cwd: string) => {
        const target = (scope: string) => path.join(cwd, scope === "project" ? "." : scope, "plugin", "crm");
        const common = { name: "crm", version: "0.1.0" };
        if (argv[3] === "list") return { code: 0, stderr: "", stdout: JSON.stringify({ ok: true, plugins: [...saved].map(scope => ({
          ...common, scope, path: target(scope), dir_name: "crm", valid: true, title: null, error: null, assets: [], shadowed_by: [],
        })) }) };
        const reply = await backendReply(argv, cwd);
        if (argv[3] !== "install") return reply;
        const scope = argv.includes("--agent") ? argv[argv.indexOf("--agent") + 1]! : "project";
        await mkdir(target(scope), { recursive: true });
        saved.add(scope);
        const body = { ...JSON.parse(reply.stdout) as Record<string, unknown>, target: target(scope), ...(scope !== "project" ? { scope } : {}) };
        return { code: 0, stderr: "", stdout: JSON.stringify(body) };
      },
    };
    await runPluginCLI(["install", "combined.zip", "--backend-project", "backend", "--backend-agent", "one"], ctx);
    await expect(runPluginCLI(["install", "combined.zip", "--backend-project", "backend", "--backend-agent", "two"], {
      ...ctx, checkpoint: async phase => { if (phase === "committed") throw new Error("interrupted"); },
    })).rejects.toThrow("interrupted");
    await runPluginCLI(["install", "combined.zip", "--backend-project", "backend", "--backend-agent", "two"], ctx);
    await runPluginCLI(["install", "combined.zip", "--backend-project", "backend"], ctx);
    const record = JSON.parse(await readFile(path.join(root, ".za38/plugins/team.resume.json"), "utf8")) as {
      frontend: Record<string, unknown>;
      backend: Record<string, unknown>;
      privateBackend: Record<string, Record<string, unknown>>;
    };
    expect(record.frontend["."]).toMatchObject({ backendTarget: "backend", backendAgents: ["one", "two"] });
    expect(record.backend.backend).toBeDefined();
    expect(Object.keys(record.privateBackend.backend!).sort()).toEqual(["one", "two"]);
  }), 90000);
