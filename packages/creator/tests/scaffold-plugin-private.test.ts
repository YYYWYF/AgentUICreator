import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { backendReply, manifest, reply, sha } from "./backend-plugin-fixture.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { installationRecords } from "../src/scaffold/plugin-installation-record.js";
import type { PythonEnvironment } from "../src/scaffold/python-environment.js";

const bytes = zipSync({ "fixture.txt": strToU8("private") });
const install = ["install", "demo.crm-1.zip"];
const all = [...install, "--backend-all-agents"];
const single = (agent: string) => [...install, "--backend-agent", agent];
let root: string;
let agents: string[];
let calls: string[];
let saved: Set<string>;
let fail: string[];
const context = () => ({
  root, confirm: async () => true,
  inspectPython: async (): Promise<PythonEnvironment> => ({
    status: "ready", installation: { command: "python", executable: "python", args: [], version: [3, 12, 4] },
  }),
  probePackage: async () => ({ status: "ready" as const, version: "0.1.15" }), execute,
});

async function add(agent: string) {
  await mkdir(path.join(root, agent, "tool"), { recursive: true });
  agents.push(agent);
}

async function execute(_: string, args: string[], cwd: string) {
  const target = (scope: string) => path.join(cwd, scope === "project" ? "." : scope, "plugin", "crm");
  if (args[3] === "list") return reply({ ok: true, plugins: [...saved].map(scope => ({
    name: "crm", dir_name: "crm", version: manifest.version, title: null, scope, valid: true, path: target(scope),
    error: null, assets: [], shadowed_by: [],
  })) });
  if (args[3] !== "install") return backendReply(args, cwd);
  expect(args).not.toContain("--force");
  expect(args[args.indexOf("--sha256") + 1]).toBe(sha(bytes));
  const batch = args.includes("--all-agents");
  const agent = args.includes("--agent") ? args[args.indexOf("--agent") + 1]! : "project";
  calls.push(batch ? "*" : agent);
  const base = { name: "crm", version: manifest.version, source: args[4], warnings: [] };
  const results = [];
  for (const scope of batch ? agents : [agent]) {
    if (fail.includes(scope)) continue;
    expect(saved.has(scope)).toBe(false);
    await mkdir(target(scope), { recursive: true });
    if (scope === "project") await writeFile(path.join(target(scope), "plugin.yaml"), JSON.stringify(manifest));
    saved.add(scope);
    results.push({ ...base, scope, ok: true, target: target(scope), archive_sha256: sha(bytes) });
  }
  const failures = fail.map(scope => ({ scope, code: "backup_failed", exit_code: 1, message: "token=secret" }));
  return batch ? reply({ ...base, ok: !fail.length, results, failures }, fail.length ? 1 : 0) : reply(results[0]);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "za38 私有 "));
  agents = []; calls = []; saved = new Set(); fail = [];
  await add("one"); await add("客户 服务");
  await writeFile(path.join(root, "agent.zip"), bytes);
  await runPluginCLI(["pack", "--id", "demo.crm", "--name", "CRM", "--release", "1", "--backend-archive", "agent.zip"], { root });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const record = async () => (await installationRecords(root, "demo.crm", true)).current;
const pending = () => path.join(root, ".za38/local/installations/private-crm.pending.json");

it("keeps project and private receipts separate and only adds new agents", async () => {
  await runPluginCLI(install, context());
  await runPluginCLI(single("客户 服务"), context());
  await runPluginCLI(all, context());
  await runPluginCLI(all, context());
  await add("third");
  await runPluginCLI(all, context());
  expect(calls).toEqual(["project", "客户 服务", "one", "third"]);
  expect((await record()).backend["."]?.plugin?.scope).toBe("project");
  expect(Object.keys((await record()).privateBackend!["."]!).sort()).toEqual(agents.sort());
});

it("saves successful batch scopes before stopping and never replays them", async () => {
  fail = ["one"];
  await expect(runPluginCLI(all, context())).rejects.toThrow("BACKEND_PARTIAL");
  expect((await record()).backend).toEqual({});
  expect(Object.keys((await record()).privateBackend!["."]!)).toEqual(["客户 服务"]);
  const progress = await readFile(pending(), "utf8");
  expect(progress).toContain("backup_failed");
  expect(progress).not.toContain("secret");
  await runPluginCLI(all, { ...context(), confirm: async () => false });
  expect(await readFile(pending(), "utf8")).toBe(progress);
  fail = [];
  await runPluginCLI(all, context());
  expect(calls).toEqual(["*", "one"]);
  expect(existsSync(pending())).toBe(false);
});

it("uses one batch initially and checks agent inventory after confirmation", async () => {
  await expect(runPluginCLI(all, { ...context(), confirm: async () => { await add("third"); return true; } })).rejects.toThrow("CHANGED");
  expect(calls).toEqual([]);
  await runPluginCLI(all, context());
  expect(calls).toEqual(["*"]);
  expect(Object.keys((await record()).privateBackend!["."]!)).toHaveLength(3);
  saved.delete("one");
  await expect(runPluginCLI(all, context())).rejects.toThrow("REVIEW");
  expect(calls).toEqual(["*"]);
});

it.each(["plugin_exists", "no_agents"])("clears a rejected %s preflight without writing any receipt", async code => {
  await expect(runPluginCLI(all, { ...context(), execute: async (python, args, dir) => args[3] === "install"
    ? { code: 2, stdout: "", stderr: code + ": rejected" } : execute(python, args, dir) })).rejects.toThrow(code);
  expect(existsSync(pending())).toBe(false);
  expect((await record()).privateBackend).toBeUndefined();
});

it("blocks ambiguous input, path aliases and frontend-only flags before writes", async () => {
  const confirm = vi.fn(async () => true);
  await symlink(path.join(root, "one"), path.join(root, "alias"), process.platform === "win32" ? "junction" : "dir");
  for (const args of [[...all, "--backend-agent", "one"], [...all, "--scope", "frontend"], ["pack", "--backend-all-agents"],
    ...["../one", "alias", "one/dir", "C:\\temp", "--force", "project", "missing"].map(single)]) {
    await expect(runPluginCLI(args, { ...context(), confirm })).rejects.toThrow();
  }
  expect(confirm).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  expect(await readdir(root)).not.toContain(".za38");
});

it.each(["wrong-path", "wrong-digest", "wrong-scope", "incomplete", "timeout", "duplicate", "exit-mismatch"])(
  "does not replay an uncertain %s batch", async mode => {
    let probes = 0;
    const ctx = { ...context(), execute: async (python: string, args: string[], dir: string) => {
      if (args[3] === "list") probes++;
      const original = await execute(python, args, dir);
      if (args[3] !== "install") return original;
      const body = JSON.parse(original.stdout) as { results: { scope: string; archive_sha256: string; target: string }[] };
      const item = body.results[0]!;
      if (mode === "wrong-path") item.target = path.join(dir, "plugin", "crm");
      if (mode === "wrong-scope") item.scope = "other";
      if (mode === "wrong-digest") item.archive_sha256 = "0".repeat(64);
      if (mode === "incomplete") body.results.pop();
      if (mode === "duplicate") body.results.push(item);
      return { ...reply(body, mode === "exit-mismatch" ? 1 : 0), timedOut: mode === "timeout" };
    } };
    await expect(runPluginCLI(all, ctx)).rejects.toThrow("BACKEND_UNKNOWN");
    const before = probes;
    await expect(runPluginCLI(all, ctx)).rejects.toThrow("BACKEND_REVIEW");
    expect(probes).toBeGreaterThan(before);
    expect(calls).toEqual(["*"]);
    expect(existsSync(pending())).toBe(true);
    expect((await record()).backend).toEqual({});
    if (mode === "incomplete") expect(Object.keys((await record()).privateBackend!["."]!)).toEqual(["one"]);
  });

it("only repairs the record after a confirmed batch and never reissues the command", async () => {
  const ctx = { ...context(), execute: async (python: string, args: string[], dir: string) => {
    const result = await execute(python, args, dir);
    if (args[3] === "install") {
      const peer = await installationRecords(root, "demo.other", true);
      await peer.save({ ...peer.current, backend: { ".": { status: "installed", version: "1" } } });
    }
    return result;
  } };
  await expect(runPluginCLI(all, ctx)).rejects.toThrow("BACKEND_RECORD");
  expect((await record()).privateBackend).toBeUndefined();
  const confirmed = await readFile(pending());
  await runPluginCLI(all, context());
  expect(calls).toEqual(["*"]);
  expect(Object.keys((await record()).privateBackend!["."]!)).toHaveLength(2);
  await writeFile(pending(), confirmed);
  await runPluginCLI(all, context());
  expect(existsSync(pending())).toBe(false);
  expect(calls).toEqual(["*"]);
});

it.each(["backup", "directory", "list"])("pauses when %s no longer proves that a failed scope is absent", async mode => {
  fail = ["one"];
  await expect(runPluginCLI(all, context())).rejects.toThrow("PARTIAL");
  if (mode === "list") saved.add("one");
  else await mkdir(path.join(root, mode === "backup" ? ".za38-plugin-backups/review" : "one/plugin/crm"), { recursive: true });
  await expect(runPluginCLI(all, context())).rejects.toThrow(/CONFLICT|REVIEW/u);
  expect(calls).toEqual(["*"]);
  expect(existsSync(pending())).toBe(true);
});

it("binds the confirmed physical Agent directory and serializes competing private tasks", async () => {
  const { rename } = await import("node:fs/promises");
  await expect(runPluginCLI(single("one"), { ...context(), confirm: async () => {
    await rename(path.join(root, "one"), path.join(root, "moved"));
    await mkdir(path.join(root, "one"));
    return true;
  } })).rejects.toThrow("CHANGED");
  expect(calls).toEqual([]);
  const result = await Promise.allSettled([runPluginCLI(single("one"), context()), runPluginCLI(single("one"), context())]);
  expect(result.filter(item => item.status === "fulfilled")).toHaveLength(1);
  expect(calls).toEqual(["one"]);
});

it("keeps per-agent versions independent and rejects a changed selection before invoking Python", async () => {
  await runPluginCLI(single("one"), context());
  await runPluginCLI(["pack", "--id", "demo.crm", "--name", "CRM", "--release", "2", "--backend-archive", "agent.zip"], { root });
  const inspectPython = vi.fn(context().inspectPython);
  await expect(runPluginCLI(["install", "demo.crm-2.zip", "--backend-all-agents"], { ...context(), inspectPython }))
    .rejects.toThrow("VERSION_CONFLICT");
  expect(inspectPython).not.toHaveBeenCalled();
  await runPluginCLI(["install", "demo.crm-2.zip", "--backend-agent", "客户 服务"], context());
  expect((await record()).privateBackend!["."]!["客户 服务"]?.version).toBe("2");
  expect((await record()).privateBackend!["."]!.one?.version).toBe("1");
});

it("maps exact Windows and UNC receipt targets to the selected private Agent", async () => {
  const { privateReceiptScope } = await import("../src/scaffold/backend-plugin-private.js");
  for (const base of ["C:/项目 A", "//server/share/项目 A"]) {
    const scope = "客户 服务";
    const target = path.win32.join(base, scope, "plugin", "crm");
    expect(privateReceiptScope(base, [scope], "crm", { target }, path.win32)).toBe(scope);
    expect(() => privateReceiptScope(base, [scope], "crm", { target, scope: "other" }, path.win32)).toThrow("UNKNOWN");
    expect(() => privateReceiptScope(base, [scope], "crm", { target: target + "-extra" }, path.win32)).toThrow("UNKNOWN");
  }
});

it("ignores unrelated ignored/file symlinks during --backend-all-agents, reports BUSY for active private pid, and validates pack --out parent", async () => {
  await writeFile(path.join(root, "target.txt"), "doc");
  await mkdir(path.join(root, ".shared-venv"), { recursive: true });
  await symlink(path.join(root, "target.txt"), path.join(root, "README.md"));
  await symlink(path.join(root, ".shared-venv"), path.join(root, "venv"), process.platform === "win32" ? "junction" : "dir");
  await runPluginCLI(all, context());
  expect(calls).toEqual(["*"]);

  // Directory symlink outside ignored names still triggers review.
  await symlink(path.join(root, "one"), path.join(root, "alias"), process.platform === "win32" ? "junction" : "dir");
  await expect(runPluginCLI(all, context())).rejects.toThrow("BACKEND_REVIEW");
  await rm(path.join(root, "alias"));

  // Active backend lock ticket matching pending private pid reports BUSY instead of REVIEW.
  const lockDir = path.join(root, ".za38/local/locks/backend");
  await mkdir(lockDir, { recursive: true });
  await writeFile(path.join(lockDir, `${process.pid}.00000000-0000-4000-8000-000000000001.json`), JSON.stringify({
    pid: process.pid, token: "00000000-0000-4000-8000-000000000001", number: 1,
  }));
  await mkdir(path.dirname(pending()), { recursive: true });
  await writeFile(pending(), JSON.stringify({
    identity: {}, request: { all: true }, targets: {}, successes: [], running: ["one"], backups: [], pid: process.pid, failures: [],
  }));
  await expect(runPluginCLI(all, context())).rejects.toThrow("BACKEND_BUSY");
  await rm(lockDir, { recursive: true, force: true });
  await rm(pending(), { force: true });

  // Missing --out parent fails early with BUSINESS_PLUGIN_WRITE_FAILED before probing Python.
  const inspectPython = vi.fn(context().inspectPython);
  await expect(runPluginCLI(
    ["pack", "--id", "demo.out", "--name", "Out", "--release", "1.0.0", "--backend-archive", "agent.zip", "--out", "missing-dir/demo.zip"],
    { root, inspectPython },
  )).rejects.toThrow("BUSINESS_PLUGIN_WRITE_FAILED");
  expect(inspectPython).not.toHaveBeenCalled();
});
