import { afterEach, describe, expect, it, vi } from "vitest";
import { runBackendUpgradeCLI, type BackendUpgradeDependencies } from "../src/scaffold/backend-upgrade.js";
import type { BackendPackageInfo } from "../src/scaffold/backend-environment.js";
import type { PythonEnvironment, PythonInstallation } from "../src/scaffold/python-environment.js";

const python: PythonInstallation = { command: "python3", args: [], version: [3, 12, 4], executable: "/usr/bin/python3" };
const ready = (): Promise<PythonEnvironment> => Promise.resolve({ status: "ready", installation: python });
const installed = (version: string): BackendPackageInfo => ({ status: "ready", version });

afterEach(() => {
  vi.restoreAllMocks();
});

function captureOutput(): string[] {
  const lines: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  return lines;
}

function dependencies(overrides: Partial<BackendUpgradeDependencies> = {}): BackendUpgradeDependencies {
  return {
    inspectPython: ready,
    probePackage: () => Promise.resolve(installed("0.1.8")),
    probeLatest: () => Promise.resolve("0.1.9"),
    runUpgrade: async () => {},
    ...overrides,
  };
}

describe("za38 backend upgrade", () => {
  it("prints the plan for --dry-run without changing the environment", async () => {
    const lines = captureOutput();
    const runUpgrade = vi.fn(async () => {});
    await runBackendUpgradeCLI(["upgrade", "--dry-run"], dependencies({ runUpgrade }));
    const output = lines.join("");
    expect(output).toContain("解释器：/usr/bin/python3");
    expect(output).toContain("当前版本：0.1.8");
    expect(output).toContain("最新版本：0.1.9");
    expect(output).toContain("pip install --upgrade za38-02-agent-core-cli");
    expect(runUpgrade).not.toHaveBeenCalled();
  });

  it("reports an up-to-date installation", async () => {
    const lines = captureOutput();
    const runUpgrade = vi.fn(async () => {});
    await runBackendUpgradeCLI(["upgrade", "-y"], dependencies({ runUpgrade, probeLatest: () => Promise.resolve("0.1.8") }));
    expect(lines.join("")).toContain("已是当前最新版本（0.1.8）");
    expect(runUpgrade).not.toHaveBeenCalled();
  });

  it("skips silently when the latest version cannot be checked", async () => {
    const lines = captureOutput();
    const runUpgrade = vi.fn(async () => {});
    await runBackendUpgradeCLI(["upgrade", "-y"], dependencies({ runUpgrade, probeLatest: () => Promise.resolve(undefined) }));
    expect(lines.join("")).toContain("请手动执行");
    expect(runUpgrade).not.toHaveBeenCalled();
  });

  it("runs the upgrade with -y and reports the new version", async () => {
    const lines = captureOutput();
    let current = "0.1.8";
    const runUpgrade = vi.fn(async () => { current = "0.1.9"; });
    await runBackendUpgradeCLI(["upgrade", "-y"], dependencies({
      runUpgrade,
      probePackage: () => Promise.resolve(installed(current)),
    }));
    expect(runUpgrade).toHaveBeenCalledWith(python, "za38-02-agent-core-cli");
    expect(lines.join("")).toContain("已升级到 0.1.9");
  });

  it("does not infer upgrade success from the version advertised by pip", async () => {
    const lines = captureOutput();
    const probePackage = vi.fn<NonNullable<BackendUpgradeDependencies["probePackage"]>>()
      .mockResolvedValueOnce(installed("0.1.8")).mockResolvedValueOnce({ status: "unavailable" });
    await expect(runBackendUpgradeCLI(["upgrade", "-y"], dependencies({ probePackage }))).rejects.toThrow("未能确认已升级");
    expect(lines.join("")).not.toContain("已升级到");
  });

  it("requires -y when confirmation is unavailable", async () => {
    captureOutput();
    await expect(runBackendUpgradeCLI(["upgrade"], dependencies())).rejects.toThrow("-y");
  });

  it("reports pip failures and suggests uv when pip is missing", async () => {
    captureOutput();
    const failure = Object.assign(new Error("exit 1"), { stdout: "No module named pip" });
    await expect(runBackendUpgradeCLI(["upgrade", "-y"], dependencies({ runUpgrade: () => Promise.reject(failure) })))
      .rejects.toThrow("uv pip install --python");
  });

  it("rejects unknown subcommands", async () => {
    captureOutput();
    await expect(runBackendUpgradeCLI(["downgrade"], dependencies())).rejects.toThrow("backend");
  });

  it("prints help", async () => {
    const lines = captureOutput();
    await runBackendUpgradeCLI(["--help"], dependencies());
    expect(lines.join("")).toContain("za38 backend upgrade");
    expect(lines.join("")).toContain("--python");
  });

  it("rejects an empty --python value", async () => {
    captureOutput();
    await expect(runBackendUpgradeCLI(["upgrade", "--python", ""], dependencies())).rejects.toThrow("--python");
  });

  it("reports an unusable explicit interpreter instead of upgrading another one", async () => {
    const lines = captureOutput();
    const runUpgrade = vi.fn(async () => {});
    const outdated = (): Promise<PythonEnvironment> => Promise.resolve({ status: "outdated", installation: { ...python, version: [3, 10, 14] } });
    await expect(runBackendUpgradeCLI(["upgrade", "--python", "/opt/old/python", "-y"], dependencies({ inspectPython: outdated, runUpgrade })))
      .rejects.toThrow("指定的解释器（/opt/old/python）");
    expect(runUpgrade).not.toHaveBeenCalled();
    expect(lines.join("")).not.toContain("pip install --upgrade");
  });
});
