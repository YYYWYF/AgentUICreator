import { execFile } from "node:child_process";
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
  /** Reserved for the actual backend integration; not used as a probe. */
  createCommand: string | null;
  pluginPackCommand?: BackendPluginCommand | null;
  pluginInstallCommand?: BackendPluginCommand | null;
}

// Fill these from the backend's official instructions when they are provided.
export const backendScaffoldTool: Readonly<BackendToolConfiguration> = {
  packageName: null,
  installCommand: null,
  createCommand: null,
  pluginPackCommand: null,
  pluginInstallCommand: null,
};

export type BackendPackageStatus = "ready" | "missing" | "unavailable";
export type BackendPackageProbe = (python: PythonInstallation, packageName: string) => Promise<BackendPackageStatus>;

const PACKAGE_PROBE_TIMEOUT_MS = 15_000;
const PACKAGE_PROBE_MAX_BUFFER = 64 * 1024;

const PACKAGE_MARKER = "__ZA38_PACKAGE_PROBE__";
const PACKAGE_SCRIPT = `import importlib.metadata, sys
try:
    importlib.metadata.distribution(sys.argv[1])
except importlib.metadata.PackageNotFoundError:
    print("${PACKAGE_MARKER}missing")
else:
    print("${PACKAGE_MARKER}ready")`;

function extractPackageStatus(stdout: string): BackendPackageStatus {
  const lines = stdout.split(/\r?\n/u);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    const markerIndex = line.indexOf(PACKAGE_MARKER);
    if (markerIndex !== -1) {
      const result = line.slice(markerIndex + PACKAGE_MARKER.length).trim();
      return result === "ready" || result === "missing" ? result : "unavailable";
    }
  }
  return "unavailable";
}

/** Only an explicit metadata result is conclusive. Python startup errors can also exit with code 1. */
export const probeBackendPackage: BackendPackageProbe = (python, packageName) => new Promise(resolve => {
  // -P keeps user installations visible without prepending the working directory.
  execFile(python.executable, ["-P", "-c", PACKAGE_SCRIPT, packageName], {
    env: pythonProbeEnv(), encoding: "utf8", timeout: PACKAGE_PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: PACKAGE_PROBE_MAX_BUFFER,
  }, (error, stdout) => {
    if (error) return resolve("unavailable");
    resolve(extractPackageStatus(stdout));
  });
});

/** Quote only the selected executable. The official arguments are already shell syntax. */
function pythonLauncher(executable: string, platform: NodeJS.Platform): string {
  return platform === "win32"
    ? `& '${executable.replaceAll("'", "''")}'`
    : `'${executable.replaceAll("'", "'\\''")}'`;
}

const PYTHON_PREFIX = /^(?:python(?:3(?:\.\d+)?)?|py(?:\s+-3(?:\.\d+)?)?)(?:\.exe)?\s+/iu;

/** Show the official pip arguments with the selected interpreter, or preserve non-pip commands verbatim. */
export function formatBackendInstallCommand(executable: string, command: string | null, platform: NodeJS.Platform = process.platform): string | null {
  const trimmed = command?.trim();
  if (!trimmed) return null;
  const args = trimmed.replace(PYTHON_PREFIX, "").replace(/^-m\s+/u, "");
  const pip = /^pip(?:3(?:\.\d+)?)?(?:\.exe)?\s+install\s+(.+)$/iu.exec(args);
  return pip ? `${pythonLauncher(executable, platform)} -m pip install ${pip[1]}` : trimmed;
}

/** Bind Python-based creation instructions without running the backend creator. */
export function formatBackendCreateCommand(executable: string, command: string | null, platform: NodeJS.Platform = process.platform): string | null {
  return command?.trim().replace(PYTHON_PREFIX, () => `${pythonLauncher(executable, platform)} `) || null;
}

export interface BackendEnvironment {
  python: PythonEnvironment;
  packageStatus: BackendPackageStatus | "unconfigured" | "skipped";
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
  if (!packageName) packageStatus = "unconfigured";
  else if (python.status !== "ready") packageStatus = "skipped";
  else {
    const probe = dependencies.probePackage ?? probeBackendPackage;
    try { packageStatus = await probe(python.installation, packageName); }
    catch { packageStatus = "unavailable"; }
  }
  return {
    python, packageStatus, tool,
    ready: python.status === "ready" && packageStatus === "ready" && Boolean(tool.createCommand?.trim()),
  };
}
