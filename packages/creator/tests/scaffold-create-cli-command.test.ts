import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCreateCLI } from "../src/scaffold/create-cli.js";

// Only the environment verdict is replaced; the command formatting stays real.
vi.mock("../src/scaffold/backend-environment.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/scaffold/backend-environment.js")>();
  return {
    ...actual,
    inspectBackendEnvironment: async () => ({
      python: {
        status: "ready" as const,
        installation: { command: "python", args: [], version: [3, 12, 9] as const, executable: "C:\\Python312\\python.exe" },
      },
      packageStatus: "outdated" as const,
      packageVersion: "0.1.5",
      tool: actual.backendScaffoldTool,
      ready: false,
    }),
  };
});

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

function captureOutput(): string[] {
  const lines: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  return lines;
}

describe("za38 create command hints", () => {
  it("prints the upgrade command for every usable shell without creating a project", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "za38-create-hints-"));
    temporaryDirectories.push(directory);
    const projectRoot = path.join(directory, "app");
    const lines = captureOutput();
    await expect(runCreateCLI(["--frontend", "none", "--backend", projectRoot])).rejects.toThrow("后端环境");

    const output = lines.join("");
    expect(output).toContain("后端脚手架包版本为 0.1.5，需要 0.1.8 或以上");
    if (process.platform === "win32") {
      expect(output).toContain("后端包升级命令（按你使用的终端选一条自行执行）：");
      expect(output).toContain("  cmd：\"C:\\Python312\\python.exe\" -m pip install --upgrade za38-02-agent-core-cli");
      expect(output).toContain("  PowerShell：& 'C:\\Python312\\python.exe' -m pip install --upgrade za38-02-agent-core-cli");
    } else {
      expect(output).toContain("后端包升级命令（请自行执行）：'C:\\Python312\\python.exe' -m pip install --upgrade za38-02-agent-core-cli");
    }
  });
});
