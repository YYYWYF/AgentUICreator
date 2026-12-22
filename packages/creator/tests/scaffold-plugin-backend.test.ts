import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { backendScaffoldTool } from "../src/scaffold/backend-environment.js";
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

it("wraps a backend ZIP offline, rejects raw ZIP installs and reports unconfigured commands in the built CLI", () =>
  temporaryProject(async root => {
    const cli = (...args: string[]) => executeFile(process.execPath, [bin, "plugin", ...args], {
      cwd: root, env: { ...process.env, ZA38_PYTHON: path.join(root, "missing python") },
    });
    await writeFile(path.join(root, "原始 文件.zip"), bytes);
    await expect(cli(...pack, "--backend-project", ".")).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("后端插件打包命令尚未接入"),
    });
    expect(existsSync(path.join(root, output))).toBe(false);
    await cli(...pack, "--backend-archive", "原始 文件.zip");
    const entries = unzipSync(await readFile(path.join(root, output)));
    expect(Object.keys(entries).sort()).toEqual(["backend/原始 文件.zip", "plugin.json"]);
    expect(entries["backend/原始 文件.zip"]).toEqual(bytes);
    await expect(cli("install", "原始 文件.zip")).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("--backend-archive") });
    await expect(cli("install", output, "--locale", "en-US")).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("Backend plugin loading is not configured"), stdout: "",
    });
    expect((await readdir(root)).sort()).toEqual([output, "原始 文件.zip"]);
  }), 30_000);

const command = {
  args: (root: string, transfer: string) => ["-m", "fixture", root, transfer],
  result: (stdout: string) => stdout === "ok" ? "success" as const : "unknown" as const,
};
const environment = {
  inspectPython: async (): Promise<PythonEnvironment> => ({
    status: "ready", installation: { command: "python", executable: "python-selected", args: [], version: [3, 12, 4] },
  }),
  probePackage: async () => ({ status: "ready" as const, version: "0.1.8" }),
};

it("exports one ZIP and loads it in an explicit backend project, cleaning staging after each operation", () =>
  temporaryProject(async root => {
    const project = path.join(root, "Agent 工程");
    await mkdir(project);
    const tool = { ...backendScaffoldTool, packageName: "fixture", pluginPackCommand: command };
    const execute = vi.fn(async (python: string, args: string[], cwd: string, signal: AbortSignal) => {
      expect(python).toBe("python-selected");
      expect(args.slice(0, 3)).toEqual(["-m", "fixture", project]);
      expect(cwd).toBe(project);
      expect(signal.aborted).toBe(false);
      await writeFile(path.join(args[3]!, "out.zip"), bytes);
      return "ok";
    });
    await runPluginCLI([...pack, "--backend-project", project], { ...environment, root, tool, execute });
    expect(execute).toHaveBeenCalledOnce();
    expect(existsSync(execute.mock.calls[0]![1][3]!)).toBe(false);
    expect(unzipSync(await readFile(path.join(root, output)))["backend/out.zip"]).toEqual(bytes);
    const load = vi.fn(async (_python: string, args: string[], cwd: string) => {
      expect(cwd).toBe(project);
      expect(path.basename(args[3]!)).toBe("out.zip");
      expect(new Uint8Array(await readFile(args[3]!))).toEqual(bytes);
      return "ok";
    });
    await runPluginCLI(["install", output, "--backend-project", project], {
      ...environment, root, tool: { ...tool, pluginPackCommand: null, pluginInstallCommand: command },
      execute: load, confirm: async () => true,
    });
    expect(load).toHaveBeenCalledOnce();
    expect(existsSync(path.dirname(load.mock.calls[0]![1][3]!))).toBe(false);
  }));

it("rejects conflicting inputs, missing or ambiguous output and an unavailable backend tool", () =>
  temporaryProject(async root => {
    const tool = { ...backendScaffoldTool, packageName: "fixture", pluginPackCommand: command };
    const args = [...pack, "--backend-project", "."];
    const inspectPython = vi.fn(environment.inspectPython);
    const ctx = { ...environment, root, tool, inspectPython };
    await expect(runPluginCLI([...args, "--backend-archive", "also.zip"], ctx)).rejects.toThrow("业务插件用法");
    await expect(runPluginCLI(["pack", "--id", "team.agent", "--backend-project", "."], ctx)).rejects.toThrow("业务插件用法");
    await expect(runPluginCLI(["pack", "--id=-.-", ...args.slice(3)], ctx)).rejects.toThrow("INVALID_ID");
    expect(inspectPython).not.toHaveBeenCalled();
    const execute = vi.fn(async () => "ok");
    await expect(runPluginCLI(args, { ...ctx, execute, probePackage: async () => ({ status: "missing" }) })).rejects.toThrow(/python-selected.*-m pip install .*TOOL_UNAVAILABLE/su);
    await expect(runPluginCLI(args, { ...ctx, execute, probePackage: async () => ({ status: "ready", version: "0.1.7" }) }))
      .rejects.toThrow(/python-selected.*-m pip install --upgrade .*TOOL_UNAVAILABLE/su);
    expect(execute).not.toHaveBeenCalled();
    await writeFile(path.join(root, output), bytes);
    await expect(runPluginCLI(args, { ...ctx, execute })).rejects.toThrow("BUSINESS_PLUGIN_OUTPUT_EXISTS");
    expect(execute).not.toHaveBeenCalled();
    await rm(path.join(root, output));
    await expect(runPluginCLI(args, { ...ctx, execute })).rejects.toThrow("EXPORT_INVALID");
    let staging = "";
    await expect(runPluginCLI(args, { ...ctx, execute: async (_, argv) => {
      staging = argv[3]!;
      for (const file of ["one.zip", "two.zip"]) await writeFile(path.join(staging, file), bytes);
      return "ok";
    } })).rejects.toThrow("EXPORT_INVALID");
    expect(staging).not.toBe("");
    expect(existsSync(staging)).toBe(false);
    expect(await readdir(root)).toEqual([]);
  }));

it("passes native paths to the selected executable as separate arguments without a shell", () =>
  temporaryProject(async root => {
    const project = path.join(root, "项目 & (A)");
    await mkdir(project);
    await writeFile(path.join(root, "input.zip"), bytes);
    await runPluginCLI([...pack, "--backend-archive", "input.zip"], { root });
    // Exercise execFile with Node as the test interpreter. No backend package is required.
    const tool = { ...backendScaffoldTool, packageName: "fixture", pluginInstallCommand: {
      ...command,
      args: (target: string, zip: string) => ["-e", [
        "const fs = require('node:fs');",
        "const [root, zip] = process.argv.slice(1);",
        "if (fs.realpathSync(root) === fs.realpathSync('.') && fs.readFileSync(zip).equals(fs.readFileSync('../input.zip'))) process.stdout.write('ok');",
      ].join("\n"), target, zip],
    } };
    await runPluginCLI(["install", output, "--backend-project", project], {
      ...environment, root, tool, confirm: async () => true,
      inspectPython: async () => ({
        status: "ready", installation: { command: "fixture", executable: process.execPath, args: [], version: [3, 12, 0] },
      }),
    });
  }));
