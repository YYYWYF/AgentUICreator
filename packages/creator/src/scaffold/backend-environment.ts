import { execFile } from "node:child_process";
import { gte, valid } from "semver";
import { inspectPythonEnvironment, pythonProbeEnv, type PythonEnvironment, type PythonInstallation } from "./python-environment.js";

/** Tool-owned Python arguments and receipt interpretation. Never supplied by a plugin. */
export interface BackendPluginCommand {
  args(projectRoot: string, outputDirectoryOrArchive: string): string[];
  result(stdout: string): "success" | "failed" | "unknown";
}

export interface BackendToolConfiguration {
  packageName: string | null;
  /** Official pip install command for display only. Never executed by environment checks. */
  installCommand: string | null;
  /** Display fallback for a detected, outdated installation. */
  upgradeCommand: string | null;
  /** Used by the backend creator after the environment check passes. */
  createCommand: string | null;
  pluginPackCommand?: BackendPluginCommand | null;
  pluginInstallCommand?: BackendPluginCommand | null;
}

export const backendScaffoldTool: Readonly<BackendToolConfiguration> = {
  packageName: "za38-02-agent-core-cli",
  installCommand: "python -m pip install za38-02-agent-core-cli",
  upgradeCommand: "python -m pip install --upgrade za38-02-agent-core-cli",
  createCommand: "python -m za38_02_agent_core_cli init",
  pluginPackCommand: null,
  pluginInstallCommand: null,
};

/** First release with the current init/generate/highcode contract and the
 * `/chat-agui` route. Older installs only print upgrade commands. */
export const MIN_BACKEND_CLI_VERSION = "0.1.8";

export type BackendPackageInfo =
  | { status: "ready"; version: string }
  | { status: "missing" | "unavailable" };
export type BackendPackageProbe = (python: PythonInstallation, packageName: string) => Promise<BackendPackageInfo>;

const PACKAGE_PROBE_TIMEOUT_MS = 15_000;
const PACKAGE_PROBE_MAX_BUFFER = 64 * 1024;
const PACKAGE_MARKER = "__ZA38_PACKAGE_PROBE__";
const PACKAGE_SCRIPT = `import importlib.metadata, json, sys
try:
    version = importlib.metadata.version(sys.argv[1])
except importlib.metadata.PackageNotFoundError:
    print("${PACKAGE_MARKER}missing")
else:
    print("${PACKAGE_MARKER}" + json.dumps({"version": version}))`;

function extractPackageInfo(stdout: string): BackendPackageInfo {
  const lines = stdout.split(/\r?\n/u);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const markerIndex = line.indexOf(PACKAGE_MARKER);
    if (markerIndex === -1) continue;
    const payload = line.slice(markerIndex + PACKAGE_MARKER.length).trim();
    if (payload === "missing") return { status: "missing" };
    try {
      const parsed: unknown = JSON.parse(payload);
      if (parsed && typeof parsed === "object" && "version" in parsed) {
        const version = parsed.version;
        if (typeof version === "string" && version) return { status: "ready", version };
      }
    } catch { /* fall through to unavailable */ }
    return { status: "unavailable" };
  }
  return { status: "unavailable" };
}

/** Only an explicit metadata result is conclusive. Python startup errors can also exit with code 1. */
export const probeBackendPackage: BackendPackageProbe = (python, packageName) => new Promise(resolve => {
  // -P keeps virtualenv and user installations visible without prepending the working directory.
  execFile(python.executable, ["-P", "-c", PACKAGE_SCRIPT, packageName], {
    env: pythonProbeEnv(), encoding: "utf8", timeout: PACKAGE_PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: PACKAGE_PROBE_MAX_BUFFER,
  }, (error, stdout) => {
    if (error) return resolve({ status: "unavailable" });
    resolve(extractPackageInfo(stdout));
  });
});

/** Windows needs different call syntax per shell: cmd cannot start a command with
 * `&`, and PowerShell does not execute a bare quoted path. Both forms are shown so
 * users can paste the command into either one. */
export type ShellCommandVariants =
  | { readonly kind: "unix"; readonly command: string }
  | { readonly kind: "windows"; readonly cmd: string; readonly powershell: string };

type LauncherShell = "posix" | "cmd" | "powershell";

/** Quote only the selected executable. The official arguments are already shell syntax. */
function pythonLauncher(executable: string, shell: LauncherShell): string {
  if (shell === "cmd") return `"${executable}"`;
  return shell === "powershell"
    ? `& '${executable.replaceAll("'", "''")}'`
    : `'${executable.replaceAll("'", "'\\''")}'`;
}

const PYTHON_PREFIX = /^(?:python(?:3(?:\.\d+)?)?|py(?:\s+-3(?:\.\d+)?)?)(?:\.exe)?\s+/iu;

function bindInterpreter(executable: string, argumentsText: string, platform: NodeJS.Platform): ShellCommandVariants {
  return platform === "win32"
    ? {
      kind: "windows",
      cmd: `${pythonLauncher(executable, "cmd")} ${argumentsText}`,
      powershell: `${pythonLauncher(executable, "powershell")} ${argumentsText}`,
    }
    : { kind: "unix", command: `${pythonLauncher(executable, "posix")} ${argumentsText}` };
}

function passthrough(command: string, platform: NodeJS.Platform): ShellCommandVariants {
  return platform === "win32" ? { kind: "windows", cmd: command, powershell: command } : { kind: "unix", command };
}

/** Show the official pip arguments with the selected interpreter, or preserve non-pip commands verbatim. */
export function formatBackendInstallCommand(executable: string, command: string | null, platform: NodeJS.Platform = process.platform): ShellCommandVariants | null {
  const trimmed = command?.trim();
  if (!trimmed) return null;
  const args = trimmed.replace(PYTHON_PREFIX, "").replace(/^-m\s+/u, "");
  const pip = /^pip(?:3(?:\.\d+)?)?(?:\.exe)?\s+install\s+(.+)$/iu.exec(args);
  return pip ? bindInterpreter(executable, `-m pip install ${pip[1]}`, platform) : passthrough(trimmed, platform);
}

/** Bind Python-based creation instructions without running the backend creator. */
export function formatBackendCreateCommand(executable: string, command: string | null, platform: NodeJS.Platform = process.platform): ShellCommandVariants | null {
  const trimmed = command?.trim();
  if (!trimmed) return null;
  return PYTHON_PREFIX.test(trimmed)
    ? bindInterpreter(executable, trimmed.replace(PYTHON_PREFIX, ""), platform)
    : passthrough(trimmed, platform);
}

/** pip upgrade instruction bound to the interpreter that `za38 create` inspected. */
export function formatPipUpgradeCommand(executable: string, packageName: string, platform: NodeJS.Platform = process.platform): ShellCommandVariants {
  return bindInterpreter(executable, `-m pip install --upgrade ${packageName}`, platform);
}

export interface BackendEnvironment {
  python: PythonEnvironment;
  packageStatus: "ready" | "outdated" | "missing" | "unavailable" | "unconfigured" | "skipped";
  packageVersion?: string;
  tool: Readonly<BackendToolConfiguration>;
  ready: boolean;
}

export interface BackendEnvironmentDependencies {
  inspectPython?: () => Promise<PythonEnvironment>;
  probePackage?: BackendPackageProbe;
  explicitPython?: string;
}

export async function inspectBackendEnvironment(
  tool: Readonly<BackendToolConfiguration> = backendScaffoldTool,
  dependencies: BackendEnvironmentDependencies = {},
): Promise<BackendEnvironment> {
  const packageName = tool.packageName?.trim() || undefined;
  const python = await (dependencies.inspectPython
    ? dependencies.inspectPython()
    : inspectPythonEnvironment(process.platform, undefined, {
      ...(dependencies.explicitPython ? { explicitPython: dependencies.explicitPython } : {}),
    }));
  let packageStatus: BackendEnvironment["packageStatus"];
  let packageVersion: string | undefined;
  if (!packageName) packageStatus = "unconfigured";
  else if (python.status !== "ready") packageStatus = "skipped";
  else {
    try {
      const info = await (dependencies.probePackage ?? probeBackendPackage)(python.installation, packageName);
      packageStatus = info.status;
      if (info.status === "ready") {
        packageVersion = info.version;
        if (!valid(info.version) || !gte(info.version, MIN_BACKEND_CLI_VERSION)) packageStatus = "outdated";
      }
    } catch { packageStatus = "unavailable"; }
  }
  return {
    python, packageStatus, ...(packageVersion ? { packageVersion } : {}), tool,
    ready: python.status === "ready" && packageStatus === "ready" && Boolean(tool.createCommand?.trim()),
  };
}
