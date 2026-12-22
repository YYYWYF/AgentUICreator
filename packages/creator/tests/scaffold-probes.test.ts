import { describe, expect, it, vi } from "vitest";
import { inspectPythonEnvironment } from "../src/scaffold/python-environment.js";
import { inspectBackendEnvironment, probeBackendPackage } from "../src/scaffold/backend-environment.js";

type ProbeCallback = (error: Error | null, stdout: string) => void;
const { execute, spawn } = vi.hoisted(() => ({
  execute: vi.fn<(command: string, args: string[], options: { env?: NodeJS.ProcessEnv }, callback: ProbeCallback) => void>(),
  spawn: vi.fn(() => { throw new Error("Mock launcher unavailable"); }),
}));
vi.mock("node:child_process", () => ({ execFile: execute, spawn }));

const python = { command: "python", args: [], executable: "/env/python", version: [3, 12, 0] } as const;
const versionOutput = "__ZA38_PYTHON_PROBE__" + JSON.stringify({ version: [3, 12, 0], executable: "/env/python" });

describe("scaffold subprocess probes", () => {
  it("isolates version checks and disables Windows launcher installs without changing the parent environment", async () => {
    const env = { PyLauncher_Allow_Install: "1", PYLAUNCHER_ALWAYS_INSTALL: "1", Python_Manager_Automatic_Install: "true", Path: "C:\\bin" };
    execute.mockImplementationOnce((_command, _args, _options, done) => done(null, versionOutput));
    await inspectPythonEnvironment("win32", undefined, { explicitPython: "py", env });
    const [, args, options] = execute.mock.calls.at(-1)!;
    expect(args.slice(0, 3)).toEqual(["-I", "-S", "-c"]);
    expect(options.env).toEqual({ Path: "C:\\bin", PYTHON_MANAGER_AUTOMATIC_INSTALL: "0" });
    expect(env.PyLauncher_Allow_Install).toBe("1");
  });

  it("isolates Windows batch shims too and never switches away from a failed explicit shim", async () => {
    const result = await inspectPythonEnvironment("win32", undefined, {
      explicitPython: "C:\\工具 目录\\python.cmd",
      env: { PYLAUNCHER_ALLOW_INSTALL: "1", ComSpec: "cmd.exe" },
    });
    expect(result.status).toBe("missing");
    expect(spawn).toHaveBeenCalledExactlyOnceWith("cmd.exe", ["/d", "/s", "/c", '""C:\\工具 目录\\python.cmd" -I -S -"'],
      expect.objectContaining({ env: { ComSpec: "cmd.exe", PYTHON_MANAGER_AUTOMATIC_INSTALL: "0" }, windowsVerbatimArguments: true }));
  });

  it.each([
    [1, "", "unavailable"],
    [0, "", "unavailable"],
    [0, "missing", "unavailable"],
    [0, "__ZA38_PACKAGE_PROBE__missing", "missing"],
    [0, "startup output\r\n__ZA38_PACKAGE_PROBE__{\"version\":\"0.1.5\"}\r\n", "ready"],
    [0, "inline prefix __ZA38_PACKAGE_PROBE__{\"version\":\"0.1.5\"}  \r\n", "ready"],
    [0, "inline prefix __ZA38_PACKAGE_PROBE__missing \n", "missing"],
    [0, "__ZA38_PACKAGE_PROBE__unexpected", "unavailable"],
    [0, "__ZA38_PACKAGE_PROBE__{\"version\":null}", "unavailable"],
    [1, "__ZA38_PACKAGE_PROBE__missing", "unavailable"],
  ] as const)("interprets exit %i and stdout %j as %s", async (code, output, expected) => {
    execute.mockImplementationOnce((_command, _args, _options, done) =>
      done(code ? Object.assign(new Error("Python failed"), { code }) : null, output));
    expect(await probeBackendPackage({ ...python, args: [] }, "fixture-backend")).toMatchObject({ status: expected });
    expect(execute.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      python.executable, ["-P", "-c", expect.stringContaining("PackageNotFoundError"), "fixture-backend"],
    ]);
  });

  it("runs only the first supported interpreter even if another environment has the package", async () => {
    execute.mockClear();
    execute.mockImplementation((command, args, _options, done) => {
      if (args.includes("-S")) done(null, versionOutput);
      else done(null, "__ZA38_PACKAGE_PROBE__" + (command === python.executable ? "missing" : JSON.stringify({ version: "0.1.5" })));
    });
    const result = await inspectBackendEnvironment(undefined, {
      inspectPython: () => inspectPythonEnvironment("linux", undefined, {
        env: { PATH: "/first:/second" }, pathExists: file => file.endsWith("/python"),
      }),
    });
    expect(result.packageStatus).toBe("missing");
    expect(execute.mock.calls.map(([command]) => command)).toEqual(["/first/python", python.executable]);
  });

  it("probes only the explicitly selected interpreter", async () => {
    execute.mockClear();
    execute.mockImplementation((command, args, _options, done) => {
      if (args.includes("-S")) done(null, versionOutput);
      else done(null, "__ZA38_PACKAGE_PROBE__missing");
    });
    const result = await inspectBackendEnvironment(undefined, { explicitPython: "/custom/python" });
    expect(result.python).toMatchObject({ status: "ready", installation: { command: "/custom/python" } });
    expect(execute.mock.calls.map(([command]) => command)).toEqual(["/custom/python", python.executable]);
  });
});
