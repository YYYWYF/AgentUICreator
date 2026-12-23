import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPythonCandidates,
  inspectPythonEnvironment,
  isWindowsBatchCommand,
  isWindowsStoreAlias,
  pythonInstallCommands,
  type PythonInvocation,
  type PythonProbe,
} from "../src/scaffold/python-environment.js";

const report = (major: number, minor: number, patch = 0, executable = "C:\\工具\\Python\\python.exe") =>
  JSON.stringify({ version: [major, minor, patch], executable });

describe("inspectPythonEnvironment", () => {
  beforeEach(() => { vi.stubEnv("ZA38_PYTHON", undefined); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("does not let an old default hide a supported versioned interpreter", async () => {
    const run: PythonProbe = async ({ command }) => command === "python3" ? report(3, 10) : command === "python3.12" ? report(3, 12, 9) : undefined;
    expect(await inspectPythonEnvironment("darwin", run)).toMatchObject({ status: "ready", installation: { command: "python3.12", version: [3, 12, 9] } });
  });

  it("accepts newer releases and returns the actual executable", async () => {
    expect(await inspectPythonEnvironment("linux", async () => report(3, 14, 1))).toMatchObject({ status: "ready", installation: { executable: "C:\\工具\\Python\\python.exe" } });
  });

  it("prefers PATH python before the Windows launcher and invokes py with arguments", async () => {
    const seen: PythonInvocation[] = [];
    const result = await inspectPythonEnvironment("win32", async invocation => {
      seen.push(invocation);
      return invocation.command === "py" && invocation.args[0] === "-3.12" ? report(3, 12) : undefined;
    });
    expect(result.status).toBe("ready");
    expect(seen[0]).toEqual({ command: "python", args: [] });
    expect(seen).toContainEqual({ command: "py", args: ["-3.12"] });
  });

  it("checks the other py launcher arguments when py -3.12 is unavailable", async () => {
    const result = await inspectPythonEnvironment("win32", async invocation => (
      invocation.command === "py" && invocation.args[0] === "-3.13" ? report(3, 13, 2) : undefined
    ));
    expect(result).toMatchObject({ status: "ready", installation: { command: "py", args: ["-3.13"], version: [3, 13, 2] } });
  });

  it("reports the newest obsolete interpreter after checking alternatives", async () => {
    const run: PythonProbe = async ({ command }) => command === "python3" ? report(3, 9, 20) : command === "python" ? report(3, 10, 14) : undefined;
    expect(await inspectPythonEnvironment("linux", run)).toMatchObject({ status: "outdated", installation: { version: [3, 10, 14] } });
  });

  it("ignores aliases, invalid output, and failed probes", async () => {
    const run: PythonProbe = async ({ command }) => command === "python" ? "Open Microsoft Store" : command === "python3" ? '{"version":[3,"12",0],"executable":"python"}' : undefined;
    expect(await inspectPythonEnvironment("win32", run)).toEqual({ status: "missing" });
  });

  it("extracts probe JSON even when a shim or startup hook writes extra stdout lines", async () => {
    const noisy = `pyenv: using 3.12.8\n__ZA38_PYTHON_PROBE__${report(3, 12, 8, "/Users/demo/.pyenv/versions/3.12.8/bin/python")}\n`;
    expect(await inspectPythonEnvironment("darwin", async ({ command }) => command === "python" ? noisy : undefined)).toMatchObject({
      status: "ready",
      installation: { command: "python", version: [3, 12, 8], executable: "/Users/demo/.pyenv/versions/3.12.8/bin/python" },
    });
  });

  it("recognizes an installed uv interpreter without downloading one", async () => {
    const seen: PythonInvocation[] = [];
    expect(await inspectPythonEnvironment("linux", async invocation => {
      seen.push(invocation);
      return invocation.command === "uv" ? report(3, 12, 10) : undefined;
    })).toMatchObject({ status: "ready", installation: { command: "uv" } });
    expect(seen.at(-1)?.args).toContain("--no-python-downloads");
    expect(seen.at(-1)?.args).toContain("--no-project");
  });

  it("prefers the first Windows PATH shim to stale virtual environment variables", () => {
    const files = new Set([
      "C:\\work\\.venv\\Scripts\\python.exe",
      "C:\\conda\\python.exe",
      "C:\\Users\\demo\\.pyenv\\pyenv-win\\shims\\python.bat",
      "C:\\Python311\\python.exe",
      "C:\\Python312\\python.exe",
      "C:\\Windows\\py.exe",
    ].map(item => item.toLowerCase()));
    const candidates = buildPythonCandidates("win32", {
      env: {
        VIRTUAL_ENV: "C:\\work\\.venv",
        CONDA_PREFIX: "C:\\conda",
        Path: "C:\\Users\\demo\\.pyenv\\pyenv-win\\shims;C:\\Python311;C:\\Python312;C:\\Windows",
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
      },
      pathExists: file => files.has(file.toLowerCase()),
    });
    expect(candidates.slice(0, 3).map(candidate => candidate.command)).toEqual([
      "C:\\Users\\demo\\.pyenv\\pyenv-win\\shims\\python.bat",
      "C:\\work\\.venv\\Scripts\\python.exe",
      "C:\\conda\\python.exe",
    ]);
    expect(isWindowsBatchCommand(candidates[0]!.command, "win32")).toBe(true);
    expect(candidates.some(item => item.command === "C:\\Python312\\python.exe")).toBe(true);
    const pyIndex = candidates.findIndex(item => item.command === "C:\\Windows\\py.exe" && item.args[0] === "-3.12");
    expect(pyIndex).toBeGreaterThan(2);
  });

  it("returns no filesystem candidates when PATH and active envs are empty", () => {
    const candidates = buildPythonCandidates("darwin", {
      env: { PATH: "", HOME: "/Users/demo" },
      pathExists: () => true,
    });
    expect(candidates).toEqual([]);
  });

  it("probes only the explicitly specified interpreter via --python or ZA38_PYTHON", async () => {
    const seen: PythonInvocation[] = [];
    const result = await inspectPythonEnvironment("linux", async invocation => {
      seen.push(invocation);
      return report(3, 12, 4, "/custom/python3.12");
    }, { explicitPython: "/custom/python3.12" });
    expect(result).toMatchObject({ status: "ready", installation: { command: "/custom/python3.12", executable: "/custom/python3.12" } });
    expect(seen).toEqual([{ command: "/custom/python3.12", args: [] }]);
  });

  it.each(["flag", "environment"])("pins the first matching command even if it is outdated (%s)", async source => {
    const seen: string[] = [];
    const result = await inspectPythonEnvironment("linux", async ({ command }) => {
      seen.push(command);
      return report(3, command === "/first/python" ? 10 : 11, 0, command);
    }, {
      env: { PATH: "/first:/second", ZA38_PYTHON: source === "flag" ? "/second/python" : "python" },
      ...(source === "flag" ? { explicitPython: "python" } : {}),
      pathExists: file => file.endsWith("/python"),
    });
    expect(result.status).toBe("outdated");
    expect(seen).toEqual(["/first/python"]);
  });
  it("falls back only when PATH python is unusable or too old", async () => {
    for (const minor of [10, 11, 12]) {
      const seen: string[] = [];
      const result = await inspectPythonEnvironment("linux", async ({ command }) => {
        seen.push(command);
        return report(3, command === "/first/python" ? minor : 13, 0, command);
      }, {
        env: { PATH: "/first:/second", VIRTUAL_ENV: "/active" },
        pathExists: file => file.endsWith("/python"),
      });
      expect(result.status).toBe("ready");
      expect(seen).toEqual(minor === 10 ? ["/first/python", "/active/bin/python"] : ["/first/python"]);
    }
  });
  it("never runs a Microsoft Store app-execution alias", async () => {
    const stub = "C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe";
    const files = new Set([stub.toLowerCase(), "c:\\windows\\py.exe"]);
    const seen: string[] = [];
    const result = await inspectPythonEnvironment("win32", async invocation => {
      seen.push(invocation.command);
      return invocation.command === "C:\\Windows\\py.exe" && invocation.args[0] === "-3.14" ? report(3, 14) : undefined;
    }, {
      env: { Path: "C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Windows", PATHEXT: ".EXE" },
      pathExists: file => files.has(file.toLowerCase()),
    });
    expect(seen).not.toContain(stub);
    expect(result).toMatchObject({ status: "ready", installation: { command: "C:\\Windows\\py.exe" } });
  });

  it("recognizes Store alias paths with either separator and any case", () => {
    expect(isWindowsStoreAlias("C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe")).toBe(true);
    expect(isWindowsStoreAlias("c:/users/x/appdata/local/microsoft/windowsapps/python3.exe")).toBe(true);
    expect(isWindowsStoreAlias("C:\\Python312\\python.exe")).toBe(false);
  });
});

describe("pythonInstallCommands", () => {
  it("suggests platform commands without installing anything", () => {
    expect(pythonInstallCommands("win32")).toEqual(["winget install --exact --id Python.Python.3.12", "py -3.12 --version"]);
    expect(pythonInstallCommands("darwin")[0]).toBe("brew install python@3.12");
    expect(pythonInstallCommands("linux").some(command => command.includes("uv python install"))).toBe(true);
  });
});
