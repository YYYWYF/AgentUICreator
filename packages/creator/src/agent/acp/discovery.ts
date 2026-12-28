import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { creatorDistributionRoot } from "../../creatorRuntimeDistribution.js";
import {
  CREATOR_ACP_ARGS_JSON_ENV, CREATOR_ACP_EXECUTABLE_ENV, CREATOR_ACP_HANDSHAKE_TIMEOUT_MS_ENV,
} from "../../shared.js";

export const HARNESS_AGENT_NPM_PACKAGE_PREFIX = "@za38.03/harness-agent";
const DEFAULT_CREATOR_MODEL_NAME = "mimo-v2.5-pro";
const moduleRequire = createRequire(import.meta.url);

export interface AcpAgentCommand {
  executable: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}

export type AcpCommandResolution =
  | { available: true; source: "env" | "npm" | "bundled" | "venv" | "path"; command: AcpAgentCommand }
  | { available: false; code: "CREATOR_ACP_AGENT_NOT_FOUND" | "CREATOR_ACP_CONFIGURATION_INVALID"; reason: string };

export function harnessAgentNpmPackageName(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  return `${HARNESS_AGENT_NPM_PACKAGE_PREFIX}-${platform}-${arch}`;
}

function exists(file: string, mode = constants.F_OK): boolean {
  try { accessSync(file, mode); return statSync(file).isFile(); } catch { return false; }
}

function listEntries(directory: string): string[] {
  try { return readdirSync(directory); } catch { return []; }
}

function resolveInstalledPackageDir(packageName: string, native: typeof path.posix | typeof path.win32): string | undefined {
  const manifestSpecifier = `${packageName}/bundle-manifest.json`;
  for (const resolver of [
    () => createRequire(path.join(creatorDistributionRoot(), "package.json")).resolve(manifestSpecifier),
    () => moduleRequire.resolve(manifestSpecifier),
  ]) {
    try { return native.dirname(resolver()); } catch { /* Try next resolver. */ }
  }
  return undefined;
}

function readEnvValue(sources: readonly (NodeJS.ProcessEnv | undefined)[], name: string, windows: boolean): string | undefined {
  const upper = name.toUpperCase();
  for (const source of sources) {
    if (!source) continue;
    const raw = windows
      ? Object.entries(source).find(([key]) => key.toUpperCase() === upper)?.[1]
      : source[name];
    const trimmed = raw?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function setEnvValue(target: NodeJS.ProcessEnv, name: string, value: string, windows: boolean): void {
  if (windows) {
    const upper = name.toUpperCase();
    for (const key of Object.keys(target)) {
      if (key.toUpperCase() === upper && key !== name) delete target[key];
    }
  }
  target[name] = value;
}

function buildAcpEnvironment(config: NodeJS.ProcessEnv, environment: NodeJS.ProcessEnv, windows: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(environment).filter(([key]) => !/^CREATOR_MODEL_/iu.test(key)),
  );
  const sources = [config, environment] as const;
  const creatorBaseUrl = readEnvValue(sources, "CREATOR_MODEL_BASE_URL", windows);
  const creatorModel = readEnvValue(sources, "CREATOR_MODEL_NAME", windows);
  const creatorApiKey = readEnvValue(sources, "CREATOR_MODEL_API_KEY", windows);
  const baseUrl = creatorBaseUrl ?? readEnvValue(sources, "HARNESS_BASE_URL", windows);
  const model = creatorModel
    ?? readEnvValue(sources, "HARNESS_MODEL", windows)
    ?? (creatorBaseUrl ? DEFAULT_CREATOR_MODEL_NAME : undefined);
  const apiKey = creatorApiKey ?? readEnvValue(sources, "HARNESS_API_KEY", windows);
  const explicitApiKeyEnv = readEnvValue(sources, "HARNESS_API_KEY_ENV", windows);

  const creatorTimeout = readEnvValue(sources, "CREATOR_MODEL_TIMEOUT_SECONDS", windows);
  const parsedTimeout = creatorTimeout !== undefined ? Number(creatorTimeout) : NaN;
  const timeout = (Number.isFinite(parsedTimeout) && parsedTimeout >= 1 ? String(parsedTimeout) : undefined)
    ?? readEnvValue(sources, "HARNESS_TIMEOUT_SECONDS", windows);

  const creatorRetries = readEnvValue(sources, "CREATOR_MODEL_MAX_RETRIES", windows);
  const parsedRetries = creatorRetries !== undefined ? Number(creatorRetries) : NaN;
  const retries = (Number.isSafeInteger(parsedRetries) && parsedRetries >= 0 ? String(parsedRetries) : undefined)
    ?? readEnvValue(sources, "HARNESS_MAX_RETRIES", windows);

  if (baseUrl) setEnvValue(env, "HARNESS_BASE_URL", baseUrl, windows);
  if (model) setEnvValue(env, "HARNESS_MODEL", model, windows);
  if (apiKey) setEnvValue(env, "HARNESS_API_KEY", apiKey, windows);
  if (creatorApiKey && (baseUrl || model)) {
    setEnvValue(env, "HARNESS_API_KEY_ENV", "HARNESS_API_KEY", windows);
  } else if (explicitApiKeyEnv) {
    setEnvValue(env, "HARNESS_API_KEY_ENV", explicitApiKeyEnv, windows);
  } else if (apiKey && (baseUrl || model)) {
    setEnvValue(env, "HARNESS_API_KEY_ENV", "HARNESS_API_KEY", windows);
  }
  if (timeout) setEnvValue(env, "HARNESS_TIMEOUT_SECONDS", timeout, windows);
  if (retries) setEnvValue(env, "HARNESS_MAX_RETRIES", retries, windows);
  return env;
}

export interface ResolveAcpCommandOptions {
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  home?: string;
  fileExists?: (file: string, mode?: number) => boolean;
  directoryEntries?: (directory: string) => string[];
  resolvePackageDir?: (packageName: string) => string | undefined;
}

export function resolveAcpCommand(
  config: NodeJS.ProcessEnv,
  {
    environment = process.env,
    platform = process.platform,
    arch = process.arch,
    home = homedir(),
    fileExists = exists,
    directoryEntries = listEntries,
    resolvePackageDir,
  }: ResolveAcpCommandOptions = {},
): AcpCommandResolution {
  const windows = platform === "win32";
  const native = windows ? path.win32 : path.posix;
  const env = buildAcpEnvironment(config, environment, windows);
  const executableName = windows ? "harness-agent.exe" : "harness-agent";
  const executable = (file: string) => (!windows || /\.exe$/iu.test(file)) && fileExists(file, windows ? constants.F_OK : constants.X_OK);
  const found = (source: "env" | "npm" | "bundled" | "venv" | "path", file: string, args = ["acp"], extra?: NodeJS.ProcessEnv): AcpCommandResolution =>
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

  const resolveBundleDir = (source: "npm" | "bundled", dir: string | undefined): AcpCommandResolution | undefined => {
    if (!dir || !native.isAbsolute(dir)) return undefined;
    const python = windows ? ["python/python.exe"] : ["python/bin/python3", "python/bin/python"];
    const lib = native.join(dir, "python", windows ? "Lib" : "lib");
    const versionedLibs = windows ? [] : directoryEntries(lib)
      .filter(name => /^python[0-9]+\.[0-9]+$/u.test(name)).map(name => native.join(lib, name));
    if (fileExists(native.join(dir, "bundle-manifest.json"))
      || [lib, ...versionedLibs].some(directory => fileExists(native.join(directory, "site-packages", "harness_agent", "__main__.py")))) {
      const file = python.map(item => native.join(dir, ...item.split("/"))).find(executable);
      if (file) {
        return found(source, file, ["-I", "-B", "-X", "utf8", "-m", "harness_agent", "acp"], {
          PYTHONNOUSERSITE: "1",
          PYTHONUTF8: "1",
          PYTHONDONTWRITEBYTECODE: "1",
        });
      }
    }
    const file = native.join(dir, "bin", executableName);
    if (executable(file)) return found(source, file);
    return undefined;
  };

  const packageName = harnessAgentNpmPackageName(platform, arch);
  const npmDir = resolvePackageDir
    ? resolvePackageDir(packageName)
    : resolveInstalledPackageDir(packageName, native);
  const npmResolution = resolveBundleDir("npm", npmDir);
  if (npmResolution) return npmResolution;

  const getEnv = (name: string) => windows
    ? Object.entries(environment).find(([key]) => key.toUpperCase() === name)?.[1]
    : environment[name];
  const local = getEnv("LOCALAPPDATA");
  const bundled = [
    readEnvValue([config, environment], "HARNESS_AGENT_DIR", windows),
    readEnvValue([config, environment], "HARNESS_BUNDLED_AGENT_DIR", windows),
    windows && local ? native.join(local, "HarnessWorkbench", "agent") : undefined,
    native.join(windows ? getEnv("USERPROFILE") ?? home : home, ".harness-workbench", "agent"),
  ];
  for (const dir of bundled) {
    const resolved = resolveBundleDir("bundled", dir);
    if (resolved) return resolved;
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
    reason: `Harness ACP is unavailable. Run "pnpm fetch:agent" to download the kernel bundle (or set HARNESS_AGENT_DIR to an extracted bundle), install ${packageName} (or harness-agent), or set CREATOR_ACP_EXECUTABLE to its absolute path.` };
}

export function acpHandshakeTimeout(config: NodeJS.ProcessEnv): number {
  const raw = config[CREATOR_ACP_HANDSHAKE_TIMEOUT_MS_ENV];
  const value = raw === undefined ? 15_000 : Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw Object.assign(new Error("CREATOR_ACP_HANDSHAKE_TIMEOUT_MS must be a positive integer."), { code: "CREATOR_ACP_CONFIGURATION_INVALID" });
  }
  return value;
}
