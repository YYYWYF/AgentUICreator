import { execFile } from "node:child_process";
import { inspectPythonEnvironment, type PythonEnvironment, type PythonInstallation } from "./python-environment.js";

export interface BackendToolConfiguration {
  packageName: string | null;
  /** Display only. Never executed by environment checks. */
  installCommand: string | null;
  /** Reserved for the actual backend integration; not used as a probe. */
  createCommand: string | null;
}

// Fill these from the backend's official instructions when they are provided.
export const backendScaffoldTool: Readonly<BackendToolConfiguration> = {
  packageName: null,
  installCommand: null,
  createCommand: null,
};

export type BackendPackageStatus = "ready" | "missing" | "unavailable";
export type BackendPackageProbe = (python: PythonInstallation, packageName: string) => Promise<BackendPackageStatus>;

/** Read distribution metadata in the selected interpreter. Do not import the
 * backend's code, run its creator, access a registry, or install anything. */
export const probeBackendPackage: BackendPackageProbe = (python, packageName) => new Promise(resolve => {
  const script = "import importlib.metadata, sys\ntry:\n importlib.metadata.distribution(sys.argv[1])\nexcept importlib.metadata.PackageNotFoundError:\n sys.exit(1)\n";
  execFile(python.executable, ["-I", "-c", script, packageName], {
    encoding: "utf8", timeout: 3000, windowsHide: true, maxBuffer: 8192,
  }, error => resolve(!error ? "ready" : error.code === 1 ? "missing" : "unavailable"));
});

export interface BackendEnvironment {
  python: PythonEnvironment;
  packageStatus: BackendPackageStatus | "unconfigured" | "skipped";
  tool: Readonly<BackendToolConfiguration>;
  ready: boolean;
}

export interface BackendEnvironmentDependencies {
  inspectPython?: () => Promise<PythonEnvironment>;
  probePackage?: BackendPackageProbe;
}

export async function inspectBackendEnvironment(
  tool: Readonly<BackendToolConfiguration> = backendScaffoldTool,
  dependencies: BackendEnvironmentDependencies = {},
): Promise<BackendEnvironment> {
  const python = await (dependencies.inspectPython ?? inspectPythonEnvironment)();
  let packageStatus: BackendEnvironment["packageStatus"];
  if (!tool.packageName?.trim()) packageStatus = "unconfigured";
  else if (python.status !== "ready") packageStatus = "skipped";
  else {
    try { packageStatus = await (dependencies.probePackage ?? probeBackendPackage)(python.installation, tool.packageName); }
    catch { packageStatus = "unavailable"; }
  }
  return {
    python, packageStatus, tool,
    ready: python.status === "ready" && packageStatus === "ready" && Boolean(tool.createCommand?.trim()),
  };
}
