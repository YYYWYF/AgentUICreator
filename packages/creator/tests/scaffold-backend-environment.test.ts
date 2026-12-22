import { exportBackendPlugin, planBackendPluginInstall } from "../src/scaffold/backend-plugin-adapter.js";
import { describe, expect, it, vi } from "vitest";
import {
  backendScaffoldTool,
  formatBackendCreateCommand,
  formatBackendInstallCommand,
  formatPipUpgradeCommand,
  inspectBackendEnvironment,
  MIN_BACKEND_CLI_VERSION,
  type BackendPackageInfo,
  type BackendToolConfiguration,
} from "../src/scaffold/backend-environment.js";
import { shellCommandLines } from "../src/scaffold/command-hints.js";
import type { PythonEnvironment, PythonInstallation } from "../src/scaffold/python-environment.js";

const python: PythonInstallation = { command: "py", args: ["-3.12"], version: [3, 12, 9], executable: "C:\\工具 目录\\Python\\python.exe" };

function pythonReady(): Promise<PythonEnvironment> {
  return Promise.resolve({ status: "ready", installation: python });
}

function packageVersion(version: string): BackendPackageInfo {
  return { status: "ready", version };
}

// Fixtures only; production keeps the real backend tool configured.
const configured: BackendToolConfiguration = {
  packageName: "fixture-backend",
  installCommand: "pip install fixture-backend --user",
  upgradeCommand: "python -m pip install --upgrade fixture-backend",
  createCommand: "python -m fixture create",
};

describe("inspectBackendEnvironment", () => {
  it("keeps the published backend package and commands configured", () => {
    expect(backendScaffoldTool).toEqual({
      packageName: "za38-02-agent-core-cli",
      installCommand: "python -m pip install za38-02-agent-core-cli",
      upgradeCommand: "python -m pip install --upgrade za38-02-agent-core-cli",
      createCommand: "python -m za38_02_agent_core_cli init",
      pluginPackCommand: null,
      pluginInstallCommand: null,
    });
  });

  it("accepts the minimum backend CLI version", async () => {
    const environment = await inspectBackendEnvironment(backendScaffoldTool, {
      inspectPython: pythonReady,
      probePackage: () => Promise.resolve(packageVersion(MIN_BACKEND_CLI_VERSION)),
    });
    expect(environment).toMatchObject({ packageStatus: "ready", packageVersion: MIN_BACKEND_CLI_VERSION, ready: true });
  });

  it("accepts newer versions", async () => {
    const environment = await inspectBackendEnvironment(backendScaffoldTool, {
      inspectPython: pythonReady,
      probePackage: () => Promise.resolve(packageVersion("1.2.0")),
    });
    expect(environment.packageStatus).toBe("ready");
    expect(environment.ready).toBe(true);
  });

  it("marks older and non-semver versions as outdated", async () => {
    for (const version of ["0.1.7", "0.1.2", "0.0.99", "0.1.3.dev1"]) {
      const environment = await inspectBackendEnvironment(backendScaffoldTool, {
        inspectPython: pythonReady,
        probePackage: () => Promise.resolve(packageVersion(version)),
      });
      expect(environment.packageStatus).toBe("outdated");
      expect(environment.packageVersion).toBe(version);
      expect(environment.ready).toBe(false);
    }
  });

  it("reports missing and unavailable packages", async () => {
    const missing = await inspectBackendEnvironment(backendScaffoldTool, {
      inspectPython: pythonReady,
      probePackage: () => Promise.resolve({ status: "missing" }),
    });
    expect(missing).toMatchObject({ packageStatus: "missing", ready: false });

    const unavailable = await inspectBackendEnvironment(backendScaffoldTool, {
      inspectPython: pythonReady,
      probePackage: () => Promise.resolve({ status: "unavailable" }),
    });
    expect(unavailable).toMatchObject({ packageStatus: "unavailable", ready: false });
  });

  it("does not claim a probe failure means the package is missing", async () => {
    const environment = await inspectBackendEnvironment(backendScaffoldTool, {
      inspectPython: pythonReady,
      probePackage: () => Promise.reject(new Error("spawn failed")),
    });
    expect(environment).toMatchObject({ packageStatus: "unavailable", ready: false });
  });

  it("skips the package probe when Python is missing or outdated", async () => {
    for (const environment of [
      { status: "missing" as const },
      { status: "outdated" as const, installation: { ...python, version: [3, 10, 14] as const } },
    ]) {
      let probed = false;
      const result = await inspectBackendEnvironment(backendScaffoldTool, {
        inspectPython: () => Promise.resolve(environment),
        probePackage: () => { probed = true; return Promise.resolve(packageVersion(MIN_BACKEND_CLI_VERSION)); },
      });
      expect(result.packageStatus).toBe("skipped");
      expect(result.ready).toBe(false);
      expect(probed).toBe(false);
    }
  });

  it("does not invent or probe a package when its name is unknown", async () => {
    let probed = false;
    const unconfigured: BackendToolConfiguration = { packageName: null, installCommand: null, upgradeCommand: null, createCommand: null };
    const bare = await inspectBackendEnvironment(unconfigured, {
      inspectPython: pythonReady,
      probePackage: () => { probed = true; return Promise.resolve(packageVersion(MIN_BACKEND_CLI_VERSION)); },
    });
    expect(bare).toMatchObject({ packageStatus: "unconfigured", ready: false });
    expect(probed).toBe(false);
  });

  it("requires the actual creation command", async () => {
    expect(await inspectBackendEnvironment({ ...configured, createCommand: null }, {
      inspectPython: pythonReady,
      probePackage: async () => packageVersion(MIN_BACKEND_CLI_VERSION),
    })).toMatchObject({ packageStatus: "ready", ready: false });
  });

  it("reports a ready package without needing an installation hint", async () => {
    expect(await inspectBackendEnvironment({ ...configured, installCommand: null }, {
      inspectPython: pythonReady,
      probePackage: async () => packageVersion(MIN_BACKEND_CLI_VERSION),
    })).toMatchObject({ packageStatus: "ready", ready: true });
  });
});

describe("backend command hints", () => {
  it("binds pip instructions to the selected executable for both Windows shells", () => {
    expect(formatBackendInstallCommand(python.executable, "pip install fixture-backend --user", "win32")).toEqual({
      kind: "windows",
      cmd: '"C:\\工具 目录\\Python\\python.exe" -m pip install fixture-backend --user',
      powershell: "& 'C:\\工具 目录\\Python\\python.exe' -m pip install fixture-backend --user",
    });
    expect(formatBackendInstallCommand("/dev/user's env/python", "python3 -m pip install fixture-backend==1", "linux"))
      .toEqual({ kind: "unix", command: "'/dev/user'\\''s env/python' -m pip install fixture-backend==1" });
    expect(formatBackendInstallCommand(python.executable, "python -m pip install --upgrade fixture-backend", "win32"))
      .toEqual({
        kind: "windows",
        cmd: '"C:\\工具 目录\\Python\\python.exe" -m pip install --upgrade fixture-backend',
        powershell: "& 'C:\\工具 目录\\Python\\python.exe' -m pip install --upgrade fixture-backend",
      });
  });

  it("preserves non-pip instructions verbatim in both Windows shells", () => {
    expect(formatBackendInstallCommand(python.executable, "uv tool install fixture-backend", "win32"))
      .toEqual({ kind: "windows", cmd: "uv tool install fixture-backend", powershell: "uv tool install fixture-backend" });
    expect(formatBackendInstallCommand("/env/python", null, "linux")).toBeNull();
  });

  it("uses the selected executable in Python creation hints and leaves custom commands intact", () => {
    expect(formatBackendCreateCommand(python.executable, "python -m fixture create", "win32")).toEqual({
      kind: "windows",
      cmd: '"C:\\工具 目录\\Python\\python.exe" -m fixture create',
      powershell: "& 'C:\\工具 目录\\Python\\python.exe' -m fixture create",
    });
    expect(formatBackendCreateCommand("/env/python", "custom-tool create", "linux")).toEqual({ kind: "unix", command: "custom-tool create" });
    expect(formatBackendCreateCommand("/env/python", "  ", "linux")).toBeNull();
  });

  it("offers the pip upgrade in both Windows shells", () => {
    expect(formatPipUpgradeCommand(python.executable, "fixture-backend", "win32")).toEqual({
      kind: "windows",
      cmd: '"C:\\工具 目录\\Python\\python.exe" -m pip install --upgrade fixture-backend',
      powershell: "& 'C:\\工具 目录\\Python\\python.exe' -m pip install --upgrade fixture-backend",
    });
    expect(formatPipUpgradeCommand("/opt/it's/python", "fixture-backend", "linux"))
      .toEqual({ kind: "unix", command: "'/opt/it'\\''s/python' -m pip install --upgrade fixture-backend" });
  });
});

describe("shell command lines", () => {
  const labels = { single: "single: {0}", alternatives: "choose one:", cmd: "cmd: {0}", powerShell: "powerShell: {0}" };

  it("reads the Windows forms as alternatives instead of two steps", () => {
    expect(shellCommandLines({ kind: "windows", cmd: "cmd-form", powershell: "ps-form" }, labels))
      .toEqual(["choose one:", "  cmd: cmd-form", "  powerShell: ps-form"]);
  });

  it("prints a single line elsewhere and keeps dollar signs literal", () => {
    expect(shellCommandLines({ kind: "unix", command: "'/env/python' -m pip install 'a$&b'" }, labels))
      .toEqual(["single: '/env/python' -m pip install 'a$&b'"]);
  });

  it("prints one line when both Windows shells run the same command", () => {
    expect(shellCommandLines({ kind: "windows", cmd: "uv tool install fixture", powershell: "uv tool install fixture" }, labels))
      .toEqual(["single: uv tool install fixture"]);
  });
});

it("keeps plugin operations independent of creation and binds them to the probed Python", async () => {
  const command = { args: (root: string, zip: string) => ["-m", "fixture", root, zip], result: () => "success" as const };
  const probePackage = vi.fn(async () => packageVersion(MIN_BACKEND_CLI_VERSION));
  const execute = vi.fn(async () => "");
  const dependencies = {
    tool: { ...configured, createCommand: null, pluginInstallCommand: command },
    inspectPython: pythonReady, probePackage, execute,
  };
  const signal = new AbortController().signal;
  const root = "C:\\开发 目录\\agent";
  await expect(exportBackendPlugin(root, signal, dependencies)).rejects.toThrow("PACK_PENDING");
  expect(probePackage).not.toHaveBeenCalled();
  const apply = await planBackendPluginInstall({ name: "agent.zip", bytes: new Uint8Array() }, dependencies);
  expect(probePackage).toHaveBeenCalledWith(python, configured.packageName);
  expect(execute).not.toHaveBeenCalled();
  await apply(root, signal);
  expect(execute).toHaveBeenCalledWith(python.executable, ["-m", "fixture", root, expect.stringMatching(/agent\.zip$/u)], root, signal);
});
