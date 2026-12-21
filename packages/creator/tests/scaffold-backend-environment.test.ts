import { exportBackendPlugin, planBackendPluginInstall } from "../src/scaffold/backend-plugin-adapter.js";
import { describe, expect, it, vi } from "vitest";
import { backendScaffoldTool, formatBackendCreateCommand, formatBackendInstallCommand, inspectBackendEnvironment, type BackendToolConfiguration } from "../src/scaffold/backend-environment.js";
import type { PythonEnvironment, PythonInstallation } from "../src/scaffold/python-environment.js";

const python: PythonInstallation = { command: "py", args: ["-3.12"], version: [3, 12, 9], executable: "C:\\工具 目录\\Python\\python.exe" };
const readyPython = async (): Promise<PythonEnvironment> => ({ status: "ready", installation: python });
// Fixtures only: no real backend package or command is assumed by production.
const configured: BackendToolConfiguration = { ...backendScaffoldTool, packageName: "fixture-backend", installCommand: "INSTALL_SENTINEL", createCommand: "CREATE_SENTINEL" };

describe("backend prerequisites", () => {
  it("keeps all official backend details unconfigured", () => {
    expect(backendScaffoldTool).toEqual({ packageName: null, installCommand: null, createCommand: null, pluginPackCommand: null, pluginInstallCommand: null });
  });
  it("does not invent or probe a package when its name is unknown", async () => {
    const probePackage = vi.fn(async () => "ready" as const);
    const result = await inspectBackendEnvironment(backendScaffoldTool, { inspectPython: readyPython, probePackage });
    expect(result).toMatchObject({ packageStatus: "unconfigured", ready: false });
    expect(probePackage).not.toHaveBeenCalled();
  });
  it("does not probe packages without a usable Python interpreter", async () => {
    const probePackage = vi.fn(async () => "ready" as const);
    expect(await inspectBackendEnvironment(configured, { inspectPython: async () => ({ status: "missing" }), probePackage })).toMatchObject({ python: { status: "missing" }, packageStatus: "skipped", ready: false });
    expect(probePackage).not.toHaveBeenCalled();
  });
  it("does not treat an obsolete interpreter as ready", async () => {
    const probePackage = vi.fn(async () => "ready" as const);
    expect(await inspectBackendEnvironment(configured, { inspectPython: async () => ({ status: "outdated", installation: { ...python, version: [3, 11, 9] } }), probePackage })).toMatchObject({ packageStatus: "skipped", ready: false });
    expect(probePackage).not.toHaveBeenCalled();
  });
  it.each(["missing", "unavailable"] as const)("keeps the selected interpreter when package status is %s", async status => {
    const probePackage = vi.fn(async () => status);
    const result = await inspectBackendEnvironment(configured, { inspectPython: readyPython, probePackage });
    expect(result).toMatchObject({ python: { installation: python }, packageStatus: status, ready: false });
    expect(probePackage.mock.calls).toEqual([[python, "fixture-backend"]]);
  });
  it("binds pip instructions to the selected executable while preserving official arguments and non-pip commands", () => {
    expect(formatBackendInstallCommand(python.executable, "pip install fixture-backend --user", "win32"))
      .toBe("& 'C:\\工具 目录\\Python\\python.exe' -m pip install fixture-backend --user");
    expect(formatBackendInstallCommand("/dev/user's env/python", "python3 -m pip install fixture-backend==1", "linux"))
      .toBe("'/dev/user'\\''s env/python' -m pip install fixture-backend==1");
    expect(formatBackendInstallCommand(python.executable, "uv tool install fixture-backend", "win32"))
      .toBe("uv tool install fixture-backend");
    expect(formatBackendInstallCommand("/env/python", null, "linux")).toBeNull();
  });
  it("uses the selected executable in Python creation hints and leaves custom commands intact", () => {
    expect(formatBackendCreateCommand(python.executable, "python -m fixture create", "win32"))
      .toBe("& 'C:\\工具 目录\\Python\\python.exe' -m fixture create");
    expect(formatBackendCreateCommand("/env/python", "custom-tool create")).toBe("custom-tool create");
  });
  it("reports already prepared dependencies as ready without needing an installation hint", async () => {
    expect(await inspectBackendEnvironment({ ...configured, installCommand: null }, { inspectPython: readyPython, probePackage: async () => "ready" })).toMatchObject({ packageStatus: "ready", ready: true });
  });
  it("still requires the actual creation command to be specified", async () => {
    expect(await inspectBackendEnvironment({ ...configured, createCommand: null }, { inspectPython: readyPython, probePackage: async () => "ready" })).toMatchObject({ packageStatus: "ready", ready: false });
  });
  it("does not claim a probe failure means the package is missing", async () => {
    expect(await inspectBackendEnvironment(configured, { inspectPython: readyPython, probePackage: async () => { throw new Error("probe failed"); } })).toMatchObject({ packageStatus: "unavailable", ready: false });
  });
});

it("keeps plugin operations independent of creation and binds them to the probed Python", async () => {
  const command = { args: (root: string, zip: string) => ["-m", "fixture", root, zip], result: () => "success" as const };
  const probePackage = vi.fn(async () => "ready" as const);
  const execute = vi.fn(async () => "");
  const dependencies = {
    tool: { ...configured, createCommand: null, pluginInstallCommand: command },
    inspectPython: readyPython, probePackage, execute,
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
