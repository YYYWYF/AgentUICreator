import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  CREATOR_ACP_ARGS_JSON_ENV, CREATOR_ACP_EXECUTABLE_ENV, CREATOR_ACP_HANDSHAKE_TIMEOUT_MS_ENV,
} from "../../shared.js";

export interface AcpAgentCommand {
  executable: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}

export type AcpCommandResolution =
  | { available: true; source: "env" | "bundled" | "venv" | "path"; command: AcpAgentCommand }
  | { available: false; code: "CREATOR_ACP_AGENT_NOT_FOUND" | "CREATOR_ACP_CONFIGURATION_INVALID"; reason: string };

function exists(file: string, mode = constants.F_OK): boolean {
  try { accessSync(file, mode); return statSync(file).isFile(); } catch { return false; }
}

function listEntries(directory: string): string[] {
  try { return readdirSync(directory); } catch { return []; }
}

export function resolveAcpCommand(
  config: NodeJS.ProcessEnv,
  { environment = process.env, platform = process.platform, home = homedir(), fileExists = exists, directoryEntries = listEntries } = {},
): AcpCommandResolution {
  const windows = platform === "win32";
  const native = windows ? path.win32 : path.posix;
  const env = Object.fromEntries(Object.entries(environment).filter(([key]) => !/^CREATOR_MODEL_/iu.test(key)));
  const executableName = windows ? "harness-agent.exe" : "harness-agent";
  const executable = (file: string) => (!windows || /\.exe$/iu.test(file)) && fileExists(file, windows ? constants.F_OK : constants.X_OK);
  const found = (source: "env" | "bundled" | "venv" | "path", file: string, args = ["acp"], extra?: NodeJS.ProcessEnv): AcpCommandResolution =>
    ({ available: true, source, command: { executable: file, args, env: { ...env, ...extra } } });
  const invalid = (reason: string): AcpCommandResolution => ({ available: false, code: "CREATOR_ACP_CONFIGURATION_INVALID", reason });
  const override = config[CREATOR_ACP_EXECUTABLE_ENV];
  const args = config[CREATOR_ACP_ARGS_JSON_ENV];
  if (override !== undefined) {
    if (!native.isAbsolute(override) || !executable(override)) return invalid("CREATOR_ACP_EXECUTABLE must name an absolute, executable file (an .exe on Windows).");
    if (args === undefined) return found("env", override);
    try {
      const parsed: unknown = JSON.parse(args);
      if (Array.isArray(parsed) && parsed.every((value): value is string => typeof value === "string" && !value.includes("\0"))) return found("env", override, parsed);
    } catch { /* Report invalid configuration below. */ }
    return invalid("CREATOR_ACP_ARGS_JSON must be a JSON array of strings.");
  }
  if (args !== undefined) return invalid("CREATOR_ACP_ARGS_JSON requires CREATOR_ACP_EXECUTABLE.");

  const getEnv = (name: string) => windows
    ? Object.entries(environment).find(([key]) => key.toUpperCase() === name)?.[1]
    : environment[name];
  const local = getEnv("LOCALAPPDATA");
  const bundled = [config.HARNESS_BUNDLED_AGENT_DIR, windows && local ? native.join(local, "HarnessWorkbench", "agent") : undefined,
    native.join(windows ? getEnv("USERPROFILE") ?? home : home, ".harness-workbench", "agent")];
  for (const dir of bundled) {
    if (!dir || !native.isAbsolute(dir)) continue;
    const python = windows ? ["python/python.exe"] : ["python/bin/python3", "python/bin/python"];
    const lib = native.join(dir, "python", windows ? "Lib" : "lib");
    const versionedLibs = windows ? [] : directoryEntries(lib)
      .filter(name => /^python[0-9]+\.[0-9]+$/u.test(name)).map(name => native.join(lib, name));
    if (fileExists(native.join(dir, "bundle-manifest.json"))
      || [lib, ...versionedLibs].some(directory => fileExists(native.join(directory, "site-packages", "harness_agent", "__main__.py")))) {
      const file = python.map(item => native.join(dir, ...item.split("/"))).find(executable);
      if (file) return found("bundled", file, ["-I", "-m", "harness_agent", "acp"], { PYTHONNOUSERSITE: "1", PYTHONUTF8: "1" });
    }
    const file = native.join(dir, "bin", executableName);
    if (executable(file)) return found("bundled", file);
  }
  const venv = getEnv("VIRTUAL_ENV");
  if (venv && native.isAbsolute(venv)) {
    const file = native.join(venv, windows ? "Scripts" : "bin", executableName);
    if (executable(file)) return found("venv", file);
  }
  for (const entry of (getEnv("PATH") ?? "").split(native.delimiter)) {
    const dir = windows ? entry.replace(/^"(.*)"$/u, "$1") : entry;
    if (!native.isAbsolute(dir)) continue;
    const file = native.join(dir, executableName);
    if (executable(file)) return found("path", file);
  }
  return { available: false, code: "CREATOR_ACP_AGENT_NOT_FOUND",
    reason: "Harness ACP is unavailable. Install harness-agent or set CREATOR_ACP_EXECUTABLE to its absolute path." };
}

export function acpHandshakeTimeout(config: NodeJS.ProcessEnv): number {
  const raw = config[CREATOR_ACP_HANDSHAKE_TIMEOUT_MS_ENV];
  const value = raw === undefined ? 15_000 : Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw Object.assign(new Error("CREATOR_ACP_HANDSHAKE_TIMEOUT_MS must be a positive integer."), { code: "CREATOR_ACP_CONFIGURATION_INVALID" });
  }
  return value;
}
