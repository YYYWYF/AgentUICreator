import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  backendScaffoldTool, formatBackendInstallCommand, inspectBackendEnvironment,
  type BackendEnvironmentDependencies, type BackendToolConfiguration,
} from "./backend-environment.js";
import { shellCommandLines } from "./command-hints.js";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import type { BackendArchive } from "./plugin-archive.js";
import { pythonProbeEnv } from "./python-environment.js";

const executeFile = promisify(execFile);
type Execute = (python: string, args: string[], cwd: string, signal: AbortSignal) => Promise<string>;

export interface BackendPluginDependencies extends BackendEnvironmentDependencies {
  tool?: Readonly<BackendToolConfiguration>;
  execute?: Execute;
  messages?: typeof zhCN.scaffold;
}

const executePython: Execute = async (python, args, cwd, signal) => {
  const { stdout } = await executeFile(python, args, { cwd, signal, windowsHide: true, env: pythonProbeEnv() });
  return stdout;
};

async function withStaging<T>(run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "za38-plugin-"));
  try { return await run(directory); }
  finally { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
}

/** Bind only the requested operation to the same interpreter used by the package probe. */
async function prepare(operation: "pack" | "install", dependencies: BackendPluginDependencies) {
  const tool = dependencies.tool ?? backendScaffoldTool;
  const command = operation === "pack" ? tool.pluginPackCommand : tool.pluginInstallCommand;
  if (!command) throw new Error(operation === "pack" ? "BUSINESS_PLUGIN_PACK_PENDING" : "BUSINESS_PLUGIN_INSTALL_PENDING");
  const { python, packageStatus } = await inspectBackendEnvironment(tool, dependencies);
  if (python.status !== "ready") throw new Error("BUSINESS_PLUGIN_PYTHON_REQUIRED");
  const executable = python.installation.executable;
  if (packageStatus !== "ready") {
    const instruction = packageStatus === "missing" ? tool.installCommand : packageStatus === "outdated" ? tool.upgradeCommand : null;
    const hint = formatBackendInstallCommand(executable, instruction);
    const { messages } = dependencies;
    const lines = hint && messages ? shellCommandLines(hint, {
      single: packageStatus === "missing" ? messages.backendInstallCommand : messages.backendUpgradeCommand,
      alternatives: packageStatus === "missing" ? messages.backendInstallCommandAlternatives : messages.backendUpgradeCommandAlternatives,
      cmd: messages.shellCommandCmd,
      powerShell: messages.shellCommandPowerShell,
    }) : [executable];
    throw new Error("BUSINESS_PLUGIN_TOOL_UNAVAILABLE", { cause: lines.join("\n") });
  }
  const execute = dependencies.execute ?? executePython;
  return async (root: string, transfer: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    let result: ReturnType<typeof command.result>;
    try {
      const stdout = await execute(executable, command.args(root, transfer), root, signal);
      result = command.result(stdout);
    } catch (cause) {
      // An interrupted process or a non-zero exit cannot prove the project is unchanged.
      throw new Error("BUSINESS_PLUGIN_BACKEND_UNKNOWN", { cause });
    }
    if (result === "failed") throw new Error("BUSINESS_PLUGIN_BACKEND_FAILED");
    if (result !== "success" || signal.aborted) throw new Error("BUSINESS_PLUGIN_BACKEND_UNKNOWN");
  };
}

/** Export the whole Agent project into an empty directory and accept one ZIP only. */
export async function exportBackendPlugin(root: string, signal: AbortSignal, dependencies: BackendPluginDependencies) {
  const run = await prepare("pack", dependencies);
  return withStaging(async directory => {
    await run(root, directory, signal);
    const files = (await readdir(directory, { withFileTypes: true })).filter(file => file.isFile() && /\.zip$/iu.test(file.name));
    const [file] = files;
    if (!file || files.length !== 1) throw new Error("BUSINESS_PLUGIN_EXPORT_INVALID");
    return { name: file.name, bytes: await readFile(path.join(directory, file.name)) };
  });
}

/** Check readiness before confirmation. Only the confirmed operation stages and loads the ZIP. */
export async function planBackendPluginInstall(archive: BackendArchive, dependencies: BackendPluginDependencies) {
  const run = await prepare("install", dependencies);
  return (root: string, signal: AbortSignal) => withStaging(async directory => {
    const file = path.join(directory, archive.name);
    await writeFile(file, archive.bytes, { flag: "wx" });
    await run(root, file, signal);
  });
}
