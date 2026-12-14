import { describe, expect, it } from "vitest";
import { inspectPythonEnvironment, pythonInstallCommands, type PythonInvocation, type PythonProbe } from "../src/scaffold/python-environment.js";

const report = (major: number, minor: number, patch = 0) => JSON.stringify({ version: [major, minor, patch], executable: "C:\\工具\\Python\\python.exe" });

describe("create Python environment checks", () => {
  it("does not let an old default hide a supported versioned interpreter", async () => {
    const run: PythonProbe = async ({ command }) => command === "python3" ? report(3, 11) : command === "python3.12" ? report(3, 12, 9) : undefined;
    expect(await inspectPythonEnvironment("darwin", run)).toMatchObject({ status: "ready", installation: { command: "python3.12", version: [3, 12, 9] } });
  });
  it("accepts newer releases and returns the actual executable", async () => {
    expect(await inspectPythonEnvironment("linux", async () => report(3, 14, 1))).toMatchObject({ status: "ready", installation: { executable: "C:\\工具\\Python\\python.exe" } });
  });
  it("uses the Windows launcher with arguments rather than a shell command", async () => {
    const seen: PythonInvocation[] = [];
    const result = await inspectPythonEnvironment("win32", async invocation => {
      seen.push(invocation);
      return invocation.command === "py" && invocation.args[0] === "-3.12" ? report(3, 12) : undefined;
    });
    expect(result.status).toBe("ready");
    expect(seen).toEqual([{ command: "py", args: ["-3.12"] }]);
  });
  it("reports the newest obsolete interpreter after checking alternatives", async () => {
    const run: PythonProbe = async ({ command }) => command === "python3" ? report(3, 9, 20) : command === "python" ? report(3, 11, 12) : undefined;
    expect(await inspectPythonEnvironment("linux", run)).toMatchObject({ status: "outdated", installation: { version: [3, 11, 12] } });
  });
  it("ignores aliases, invalid output, and failed probes", async () => {
    const run: PythonProbe = async ({ command }) => command === "python" ? "Open Microsoft Store" : command === "python3" ? '{"version":[3,"12",0],"executable":"python"}' : undefined;
    expect(await inspectPythonEnvironment("win32", run)).toEqual({ status: "missing" });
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
  it("offers platform-specific installation commands", () => {
    expect(pythonInstallCommands("win32")[0]).toContain("Python.Python.3.12");
    expect(pythonInstallCommands("darwin")[0]).toBe("brew install python@3.12");
    expect(pythonInstallCommands("linux")).toContain("uv python install 3.12");
  });
});
