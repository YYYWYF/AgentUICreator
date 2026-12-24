import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { backendReply, manifest, reply, sha } from "./backend-plugin-fixture.js";
import { choosePackage } from "../src/scaffold/plugin-definition.js";
import { zhCN } from "../src/ui/i18n/zh-CN.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import type { PythonEnvironment } from "../src/scaffold/python-environment.js";

const executeFile = promisify(execFile);
const bin = fileURLToPath(new URL("../dist/za38-cli.js", import.meta.url));
const bytes = zipSync({ "fixture.txt": strToU8("test input only") });
const pack = ["pack", "--id", "team.agent", "--name", "基金查询", "--release", "1.0.0"];
const output = "team.agent-1.0.0.zip";

async function temporaryProject(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "za38 后端 "));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

it("wraps a backend ZIP offline, rejects raw ZIP installs and reports a missing interpreter in the built CLI", () =>
  temporaryProject(async root => {
    const cli = (...args: string[]) => executeFile(process.execPath, [bin, "plugin", ...args], {
      cwd: root, env: { ...process.env, ZA38_PYTHON: path.join(root, "missing python") },
    });
    await writeFile(path.join(root, "原始 文件.zip"), bytes);
    await mkdir(path.join(root, "crm", "tool"), { recursive: true });
    await expect(cli(...pack, "--backend-project", ".")).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("PYTHON_REQUIRED"),
    });
    expect(existsSync(path.join(root, output))).toBe(false);
    await cli(...pack, "--backend-archive", "原始 文件.zip");
    const entries = unzipSync(await readFile(path.join(root, output)));
    expect(Object.keys(entries).sort()).toEqual(["backend/原始 文件.zip", "plugin.json"]);
    expect(entries["backend/原始 文件.zip"]).toEqual(bytes);
    await expect(cli("install", "原始 文件.zip")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("--backend-archive") });
    await expect(cli("install", output, "--locale", "en-US")).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("PYTHON_REQUIRED"), stdout: "",
    });
    expect((await readdir(root)).sort()).toEqual(["crm", output, "原始 文件.zip"]);
  }), 30_000);

const environment = {
  inspectPython: async (): Promise<PythonEnvironment> => ({
    status: "ready", installation: { command: "python", executable: "python-selected", args: [], version: [3, 12, 4] },
  }),
  probePackage: async () => ({ status: "ready" as const, version: "0.1.15" }),
};

async function targets(root: string) {
  for (const name of ["crm", "客户 查询"]) await mkdir(path.join(root, name, "tool"), { recursive: true });
}
const source = [...pack, "--backend-project", ".", "--backend-source", "客户 查询", "--backend-name", "crm"];
const install = ["install", output];
function packed(archive: string) {
  return reply({ ok: true, archive, sha256: sha(bytes), manifest, files: ["plugin.yaml"], warnings: [] });
}

it("selects one source, exports repeatably, previews, rechecks and installs the original bytes", () =>
  temporaryProject(async root => {
    await targets(root);
    const project = path.join(root, "项目 & (A)");
    await mkdir(project);
    const staged: string[] = [];
    const commands: string[] = [];
    const execute = vi.fn(async (python: string, args: string[], cwd: string, signal: AbortSignal) => {
      expect(python).toBe("python-selected");
      expect(args.slice(0, 3)).toEqual(["-m", "za38_02_agent_core_cli", "plugin"]);
      expect(args.at(-1)).toBe("--json");
      expect(signal.aborted).toBe(false);
      commands.push(args[3]!);
      if (args[3] === "pack") {
        expect(args.slice(4, 6)).toEqual([path.join(cwd, "客户 查询"), "-o"]);
        expect(args.slice(7, -1)).toEqual(["--name", "crm", "--version", "0.1.0", "--dependency", "a>=1", "--dependency", "b"]);
        staged.push(args[6]!);
        await writeFile(args[6]!, bytes);
        return packed(args[6]!);
      }
      if (args[3] === "list") expect(args.slice(4, -1)).toEqual(["--project", cwd]);
      else {
        staged.push(args[4]!);
        expect(new Uint8Array(await readFile(args[4]!))).toEqual(bytes);
        if (args[3] === "install") expect(args.slice(5, -1)).toEqual(["--project", cwd, "--sha256", sha(bytes)]);
      }
      return backendReply(args, cwd);
    });
    const ctx = { ...environment, root, execute };
    const args = [...source, "--backend-version", "0.1.0", "--backend-dependency", "a>=1", "--backend-dependency", "b"];
    await runPluginCLI(args, ctx);
    await runPluginCLI([...args, "--out", "copy.zip"], ctx);
    for (const file of [output, "copy.zip"]) expect(unzipSync(await readFile(path.join(root, file)))["backend/plugin.zip"]).toEqual(bytes);
    const load = [...install, "--backend-project", project];
    await runPluginCLI(load, { ...ctx, confirm: async () => false });
    expect(await readdir(project)).toEqual([]);
    expect(commands).toEqual(["pack", "pack", "inspect", "list"]);
    await runPluginCLI(load, { ...ctx, confirm: async () => true });
    expect(commands.slice(4)).toEqual(["inspect", "list", "list", "install"]);
    for (const file of staged) expect(existsSync(path.dirname(file))).toBe(false);
    const record = JSON.parse(await readFile(path.join(root, ".za38/plugins/team.agent.json"), "utf8"));
    expect(record.backend["项目 & (A)"]).toEqual({ version: "1.0.0", status: "installed",
      plugin: { name: "crm", version: "0.1.0", scope: "project" } });
  }));

it("requires one valid source, a valid identity, one confined ZIP and a supported tool", () =>
  temporaryProject(async root => {
    await targets(root);
    const inspectPython = vi.fn(environment.inspectPython);
    const execute = vi.fn(async (_: string, argv: string[]) => packed(argv[6]!));
    const ctx = { ...environment, root, inspectPython, execute };
    const args = [...pack, "--backend-project", "."];
    await expect(runPluginCLI(args, ctx)).rejects.toThrow(/crm.*客户 查询/su);
    for (const extra of [["--backend-source", "../"], ["--backend-source", "客户 查询"],
      ["--backend-source", "crm", "--backend-version", "v1"], ["--backend-source", "crm", "--backend-name", "中文"]]) {
      await expect(runPluginCLI([...args, ...extra], ctx)).rejects.toThrow(/BACKEND_SOURCE/u);
    }
    for (const [flag, value] of [
      ["--backend-name", ""], ["--backend-name", "x".repeat(65)], ["--backend-version", "01.0.0"],
      ["--backend-dependency", "--bad"], ["--backend-dependency", "bad requirement"], ["--backend-dependency", "crm>="],
      ["--backend-dependency", "crm>=1\nother"], ["--backend-dependency", "crm=1"],
    ] as const) {
      await expect(runPluginCLI([...args, "--backend-source", "crm", flag + "=" + value], ctx))
        .rejects.toThrow(new RegExp(flag + ".*BUSINESS_PLUGIN_BACKEND_SOURCE", "u"));
    }
    await expect(runPluginCLI([...args, "--backend-source", "客户 查询"], ctx)).rejects.toThrow("--backend-name");
    await expect(runPluginCLI([...source, "--backend-archive", "also.zip"], ctx)).rejects.toThrow("业务插件用法");
    await expect(runPluginCLI(["pack", "--id", "team.agent", "--backend-project", "."], ctx)).rejects.toThrow("业务插件用法");
    await expect(runPluginCLI(["pack", "--id=-.-", ...args.slice(3)], ctx)).rejects.toThrow("INVALID_ID");
    expect(inspectPython).not.toHaveBeenCalled();
    await expect(runPluginCLI(source, { ...ctx, probePackage: async () => ({ status: "missing" }) })).rejects.toThrow(/python-selected.*-m pip install .*TOOL_UNAVAILABLE/su);
    await expect(runPluginCLI(source, { ...ctx, probePackage: async () => ({ status: "ready", version: "0.1.14" }) }))
      .rejects.toThrow(/python-selected.*-m pip install --upgrade .*TOOL_UNAVAILABLE/su);
    await writeFile(path.join(root, output), bytes);
    await expect(runPluginCLI(source, ctx)).rejects.toThrow("BUSINESS_PLUGIN_OUTPUT_EXISTS");
    expect(execute).not.toHaveBeenCalled();
    await rm(path.join(root, output));
    await expect(runPluginCLI(source, ctx)).rejects.toThrow("EXPORT_INVALID");
    for (const mode of ["multiple", "outside", "mismatch"]) {
      await expect(runPluginCLI(source, { ...ctx, execute: async (_, argv) => {
        const zip = argv[6]!;
        await writeFile(zip, mode === "mismatch" ? "bad" : bytes);
        if (mode === "multiple") await writeFile(path.join(path.dirname(zip), "two.zip"), bytes);
        return packed(mode === "outside" ? path.join(root, "other.zip") : zip);
      } })).rejects.toThrow("EXPORT_INVALID");
      expect(existsSync(path.join(root, output))).toBe(false);
    }
  }));

it("rescans a legacy definition and stores the selected source and independent backend options", () =>
  temporaryProject(async root => {
    await targets(root);
    const dir = path.join(root, ".za38/packaging");
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, "team.agent.json");
    await writeFile(file, JSON.stringify({ id: "team.agent", name: "基金", version: "1.0.0",
      publisher: { id: "team", name: "team" }, backend: { project: "." } }));
    const answers = ["1", "", "", "", "2", "crm", "2.1.0", "a>=1", "b", ""];
    const selected = await choosePackage(root, async () => root, async (_, initial) => answers.shift() || initial || "", zhCN.scaffold);
    await selected.save(new Map());
    expect(JSON.parse(await readFile(file, "utf8")).backend).toEqual({
      project: ".", source: "客户 查询", name: "crm", version: "2.1.0", dependencies: ["a>=1", "b"],
    });
  }));

async function offline(root: string) {
  await writeFile(path.join(root, "agent.zip"), bytes);
  await runPluginCLI([...pack, "--backend-archive", "agent.zip"], { root });
  return { root, ...environment, confirm: async () => true };
}
function listed(root: string, scope = "project", valid = true) {
  return reply({ ok: true, plugins: [{ scope, name: valid ? "crm" : "broken", dir_name: "crm", valid,
    version: valid ? "0.1.0" : null, title: null, error: valid ? null : "invalid_manifest",
    path: path.join(root, scope === "project" ? "." : scope, "plugin/crm"), assets: [], shadowed_by: ["agent2"] }] });
}

it("shows dependency, shadowing and damaged entries and refuses project conflicts and old records", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    const confirm = vi.fn(ctx.confirm);
    const log = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      for (const valid of [true, false]) {
        const execute = async (_: string, args: string[]) => args[3] === "list" ? listed(root, "project", valid) : backendReply(args, root);
        await expect(runPluginCLI(install, { ...ctx, confirm, execute })).rejects.toThrow("BACKEND_CONFLICT");
      }
      const outputText = log.mock.calls.map(call => call[0]).join("");
      for (const value of ["requests>=2.28", "extra_module", "agent2", "invalid_manifest", "SDK"]) expect(outputText).toContain(value);
      const folder = path.join(root, ".za38/plugins");
      await mkdir(folder, { recursive: true });
      const old = JSON.stringify({ id: "team.agent", frontend: {}, backend: { ".": { status: "installed", version: "1.0.0" } } });
      await writeFile(path.join(folder, "team.agent.json"), old);
      const execute = vi.fn((_: string, args: string[]) => backendReply(args, root));
      await expect(runPluginCLI(install, { ...ctx, confirm, execute })).rejects.toThrow("BACKEND_REVIEW");
      expect(execute.mock.calls.map(call => call[1][3])).toEqual(["inspect", "list"]);
      expect(confirm).not.toHaveBeenCalled();
      expect(await readFile(path.join(folder, "team.agent.json"), "utf8")).toBe(old);
    } finally { log.mockRestore(); }
  }));

it.each(["zip", "project", "list", "record"])("invalidates confirmation when %s changes", mode =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    const project = path.join(root, "backend");
    await mkdir(project);
    let changed = false;
    const execute = vi.fn(async (_: string, args: string[], cwd: string) =>
      changed && mode === "list" && args[3] === "list" ? listed(cwd, "agent1") : backendReply(args, cwd));
    const confirm = async () => {
      changed = true;
      if (mode === "zip") await writeFile(path.join(root, output), bytes);
      if (mode === "project") {
        const { rename } = await import("node:fs/promises");
        await rename(project, project + "-old");
        await mkdir(project);
      }
      if (mode === "record") {
        await mkdir(path.join(root, ".za38/plugins"), { recursive: true });
        await writeFile(path.join(root, ".za38/plugins/peer.app.json"), JSON.stringify({ id: "peer.app", frontend: {}, backend: {} }));
      }
      return true;
    };
    await expect(runPluginCLI([...install, "--backend-project", "backend"], { ...ctx, execute, confirm })).rejects.toThrow(/CHANGED/u);
    expect(execute.mock.calls.some(call => call[1][3] === "install")).toBe(false);
  }));

it.each(["timeout", "signal", "wrong-target", "digest", "version", "bad-json", "partial", "record-write"])(
  "keeps uncertain %s writes out of successful records and prevents replay", mode =>
    temporaryProject(async root => {
      const ctx = await offline(root);
      const execute = vi.fn(async (_: string, args: string[], cwd: string) => {
        const result = await backendReply(args, cwd);
        if (args[3] !== "install") return result;
        if (mode === "record-write") {
          await mkdir(path.join(root, ".za38/plugins"), { recursive: true });
          await writeFile(path.join(root, ".za38/plugins/peer.app.json"), JSON.stringify({ id: "peer.app", frontend: {}, backend: {} }));
          return result;
        }
        if (mode === "signal") return { ...result, signal: "SIGINT" as const };
        if (mode === "timeout") return { ...result, timedOut: true };
        if (mode === "bad-json") return { ...result, stdout: "not JSON" };
        if (mode === "partial") return reply({ ok: false, results: [], failures: [{ scope: "a", code: "backup_failed", message: "busy", exit_code: 1 }] }, 1);
        const fields = mode === "digest" ? { archive_sha256: "1".repeat(64) } : mode === "version" ? { version: "other" } : { target: root };
        return reply({ ...JSON.parse(result.stdout), ...fields });
      });
      await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow(/BACKEND_(UNKNOWN|RECORD)/u);
      await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow(/BACKEND_REVIEW/u);
      expect(execute.mock.calls.filter(call => call[1][3] === "install")).toHaveLength(1);
      expect(existsSync(path.join(root, ".za38/plugins/team.agent.json"))).toBe(false);
    }));

it("excludes another writer even from another workspace and allows a private name", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    const backend = path.join(root, "backend");
    await mkdir(backend);
    const inner = await offline(backend);
    let conflict = "";
    const execute = async (_: string, args: string[], cwd: string) => {
      if (args[3] === "list") return listed(cwd, "agent2");
      if (args[3] === "install") {
        try { await runPluginCLI(install, { ...inner, execute: (_python, argv, dir) => backendReply(argv, dir) }); }
        catch (error) { conflict = String(error); }
      }
      return backendReply(args, cwd);
    };
    await runPluginCLI([...install, "--backend-project", backend], { ...ctx, execute });
    expect(conflict).toContain("BACKEND_BUSY");
  }));

it("binds the physical backend chosen through a workspace alias and refuses changed aliases", () =>
  temporaryProject(async root => {
    const { symlink, unlink } = await import("node:fs/promises");
    const ctx = await offline(root);
    const alias = path.join(root, "alias");
    const link = async (folder: string) => {
      const dir = path.join(root, folder);
      await mkdir(dir);
      await symlink(dir, alias, process.platform === "win32" ? "junction" : "dir");
    };
    await link("first");
    const execute = vi.fn((_: string, args: string[], cwd: string) => backendReply(args, cwd));
    await expect(runPluginCLI([...install, "--backend-project", "alias"], { ...ctx, execute, confirm: async () => {
      await unlink(alias);
      await link("second");
      return true;
    } })).rejects.toThrow("BACKEND_CHANGED");
    expect(execute.mock.calls.some(call => call[1][3] === "install")).toBe(false);
  }));

it("preserves drive colons, hides credentials, and does not launch plugin operations on CLI 0.1.14", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    const execute = vi.fn(async () => ({ code: 2, stdout: "", stderr: "missing_manifest: D:\\原始 项目\\agent.zip: missing" }));
    await expect(runPluginCLI(install, { ...ctx, execute, probePackage: async () => ({ status: "ready", version: "0.1.14" }) }))
      .rejects.toThrow("0.1.15");
    expect(execute).not.toHaveBeenCalled();
    await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow(/missing_manifest.*D:\\原始 项目\\agent.zip: missing/u);
    execute.mockResolvedValueOnce({ code: 1, stdout: "", stderr: "broken: Authorization: Bearer sensitive-value" });
    await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow(/^(?!.*sensitive-value).*broken.*exit=1/u);
  }));

it("checks project files before reusing a receipt without Python or replaying the install", () =>
  temporaryProject(async root => {
    const { rename, symlink } = await import("node:fs/promises");
    const ctx = await offline(root);
    const execute = vi.fn((_: string, args: string[], cwd: string) => backendReply(args, cwd));
    await runPluginCLI(install, { ...ctx, execute });
    const inspectPython = vi.fn(ctx.inspectPython);
    const confirm = vi.fn(ctx.confirm);
    const reuse = () => runPluginCLI(install, { ...ctx, execute, inspectPython, confirm });
    const dir = path.join(root, "plugin/crm");
    const file = path.join(dir, "plugin.yaml");
    const record = path.join(root, ".za38/plugins/team.agent.json");
    const before = await readFile(record);
    await writeFile(file, "schema_version: 1\nname: crm\nversion: 0.1.0\n");
    await reuse();
    for (const text of ["name: [", "schema_version: 1\nname: other\nversion: 0.1.0", JSON.stringify({ ...manifest, version: "2.0.0" })]) {
      await writeFile(file, text);
      await expect(reuse()).rejects.toThrow("BACKEND_REVIEW");
    }
    await rm(file);
    await expect(reuse()).rejects.toThrow("BACKEND_REVIEW");
    await writeFile(file, JSON.stringify(manifest));
    await rename(dir, dir + "-old");
    await expect(reuse()).rejects.toThrow("BACKEND_REVIEW");
    await symlink(dir + "-old", dir, process.platform === "win32" ? "junction" : "dir");
    await expect(reuse()).rejects.toThrow("BACKEND_REVIEW");
    expect(inspectPython).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(execute.mock.calls.filter(call => call[1][3] === "install")).toHaveLength(1);
    expect(await readFile(record)).toEqual(before);
  }));

it("stops even on a saved receipt if a local operation still needs reconciliation", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    const execute = vi.fn((_: string, args: string[], cwd: string) => backendReply(args, cwd));
    await runPluginCLI(install, { ...ctx, execute });
    const pending = path.join(root, ".za38/local/installations/project-crm.pending.json");
    await writeFile(pending, "{}");
    await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow("BACKEND_REVIEW");
    expect(execute.mock.calls.filter(call => call[1][3] === "install")).toHaveLength(1);
  }));

it("uses an existing plugin's identity without inferring it from the archive or folder", () =>
  temporaryProject(async root => {
    await writeFile(path.join(root, "plugin.yaml"), "name: crm");
    const execute = vi.fn(async (_: string, argv: string[]) => {
      expect(argv.slice(7)).toEqual(["--json"]);
      await writeFile(argv[6]!, bytes);
      return packed(argv[6]!);
    });
    await runPluginCLI([...pack, "--backend-project", "."], { root, ...environment, execute });
    expect(execute).toHaveBeenCalledOnce();
  }));

it("identifies the target, installed inner plugin and outer versions before probing for a different release", () =>
  temporaryProject(async root => {
    await offline(root);
    await mkdir(path.join(root, "agent"));
    const folder = path.join(root, ".za38/plugins");
    await mkdir(folder, { recursive: true });
    const record = { id: "team.agent", frontend: {}, backend: { agent: {
      status: "installed", version: "1.0.1", plugin: { scope: "project", name: "crm", version: "0.2.0" },
    } } };
    const file = path.join(folder, "team.agent.json");
    await writeFile(file, JSON.stringify(record));
    const inspectPython = vi.fn(environment.inspectPython);
    const confirm = vi.fn(async () => true);
    const args = [...install, "--locale", "en-US", "--backend-project", "agent"];
    await expect(runPluginCLI(args, { root, inspectPython, confirm }))
      .rejects.toThrow(/team\.agent.*Backend.*agent.*1\.0\.1 → 1\.0\.0.*crm.*0\.2\.0.*VERSION_CONFLICT/su);
    expect(inspectPython).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(await readFile(file, "utf8")).toBe(JSON.stringify(record));
  }));

it("reconciles a confirmed receipt after a record failure, then only retries cleanup", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    let loads = 0;
    const execute = async (_: string, args: string[], cwd: string) => {
      if (args[3] === "list" && loads) return listed(cwd);
      if (args[3] === "install") {
        loads++;
        await mkdir(path.join(root, ".za38/plugins"), { recursive: true });
        await writeFile(path.join(root, ".za38/plugins/peer.app.json"), JSON.stringify({ id: "peer.app", frontend: {}, backend: {} }));
      }
      return backendReply(args, cwd);
    };
    const pending = path.join(root, ".za38/local/installations/project-crm.pending.json");
    await expect(runPluginCLI(install, { ...ctx, execute })).rejects.toThrow("BACKEND_RECORD");
    const marker = await readFile(pending);
    await runPluginCLI(install, { ...ctx, execute, confirm: async () => false });
    expect(await readFile(pending)).toEqual(marker);
    await runPluginCLI(install, { ...ctx, execute });
    expect(loads).toBe(1);
    expect(existsSync(pending)).toBe(false);
    await writeFile(pending, marker);
    const inspectPython = vi.fn(ctx.inspectPython);
    await runPluginCLI(install, { ...ctx, inspectPython, execute });
    expect(inspectPython).not.toHaveBeenCalled();
    expect(existsSync(pending)).toBe(false);
  }));

it("limits simulated batch retries to explicitly failed, independently absent scopes", async () => {
  const { verifiedRetryScopes } = await import("../src/scaffold/backend-plugin-process.js");
  const scopes = ["saved", "failed", "uncertain"].map(scope => ({ scope, target: path.resolve(scope, "plugin", "crm") }));
  const batch = { ok: false as const, results: [{ name: "crm", version: "1", target: scopes[0]!.target }],
    failures: ["saved", "failed", "uncertain", "new-agent"].map(scope => ({ scope, code: "backup_failed", message: "", exit_code: 1 })) };
  expect(verifiedRetryScopes(scopes, batch, new Set(["saved", "failed", "new-agent"]))).toEqual(["failed"]);
});

it("takes the workspace ticket after confirmation, serializing even unrelated backend targets", () =>
  temporaryProject(async root => {
    const ctx = await offline(root);
    for (const project of ["first", "second"]) await mkdir(path.join(root, project));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const firstStarted = new Promise<void>(resolve => { entered = resolve; });
    const writes: string[] = [];
    const execute = async (_: string, args: string[], cwd: string) => {
      if (args[3] === "install") {
        writes.push(path.basename(cwd));
        entered();
        await gate;
      }
      return backendReply(args, cwd);
    };
    const first = runPluginCLI([...install, "--backend-project", "first"], { ...ctx, execute, confirm: async () => {
      expect(existsSync(path.join(root, ".za38/local/locks"))).toBe(false);
      return true;
    } });
    await firstStarted;
    const second = runPluginCLI([...install, "--backend-project", "second"], { ...ctx, execute });
    const folder = path.join(root, ".za38/local/locks");
    try {
      await vi.waitFor(async () => expect((await readdir(folder)).filter(name => name.endsWith(".json"))).toHaveLength(2));
      expect(writes).toEqual(["first"]);
    } finally { release(); }
    await first;
    await expect(second).rejects.toThrow("RECORD_CHANGED");
    expect(writes).toEqual(["first"]);
    expect(await readdir(folder)).toEqual([]);
  }));

it("reports an unsaved definition separately after a successful ZIP publication", () =>
  temporaryProject(async root => {
    await writeFile(path.join(root, "agent.zip"), bytes);
    const folder = path.join(root, ".za38/packaging/team.agent.json");
    await mkdir(folder, { recursive: true });
    const run = executeFile(process.execPath, [bin, "plugin", "pack"], { cwd: root, timeout: 30000 });
    run.child.stdin?.end(["2", "1", "agent.zip", "team.agent", "Demo", "1.0.0", "Team", "y", "y"].join("\n") + "\n");
    await expect(run).rejects.toMatchObject({ stderr: expect.stringContaining("DEFINITION_NOT_SAVED") });
    expect(unzipSync(await readFile(path.join(root, output)))["backend/agent.zip"]).toEqual(bytes);
    expect(await readdir(folder)).toEqual([]);
  }));
