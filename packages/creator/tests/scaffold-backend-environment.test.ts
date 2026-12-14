import { describe, expect, it, vi } from "vitest";
import { backendScaffoldTool, inspectBackendEnvironment, type BackendToolConfiguration } from "../src/scaffold/backend-environment.js";
import type { PythonEnvironment, PythonInstallation } from "../src/scaffold/python-environment.js";

const python: PythonInstallation = { command: "py", args: ["-3.12"], version: [3, 12, 9], executable: "C:\\工具 目录\\Python\\python.exe" };
const readyPython = async (): Promise<PythonEnvironment> => ({ status: "ready", installation: python });
// Fixtures only: no real backend package or command is assumed by production.
const configured: BackendToolConfiguration = { packageName: "fixture-backend", installCommand: "INSTALL_SENTINEL", createCommand: "CREATE_SENTINEL" };

describe("backend prerequisites", () => {
  it("keeps all three official backend details unconfigured", () => {
    expect(backendScaffoldTool).toEqual({ packageName: null, installCommand: null, createCommand: null });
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
  it("checks the package in the selected interpreter and never executes install/create commands", async () => {
    const probePackage = vi.fn(async () => "missing" as const);
    expect(await inspectBackendEnvironment(configured, { inspectPython: readyPython, probePackage })).toMatchObject({ packageStatus: "missing", ready: false });
    expect(probePackage.mock.calls).toEqual([[python, "fixture-backend"]]);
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
