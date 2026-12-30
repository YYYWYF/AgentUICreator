import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as environment from "../src/scaffold/backend-environment.js";
import { runCreateCLI } from "../src/scaffold/create-cli.js";
import * as installer from "../src/scaffold/dependency-install.js";

// Keep the workspace writer and both adapters real. No interpreter or registry is needed.
const execute = vi.hoisted(() => vi.fn((
  _exe: string, _args: string[], _options: { cwd: string }, done: (error: Error | null) => void,
) => done(null)));
vi.mock("node:child_process", async importOriginal => ({
  ...await importOriginal<typeof import("node:child_process")>(), execFile: execute,
}));

const python = { command: "python", args: [], executable: "C:\\开发 环境\\python.exe", version: [3, 11, 7] } as const;
let parent: string;
let root: string;
beforeEach(async () => {
  parent = await mkdtemp(path.join(os.tmpdir(), "za38 模拟 "));
  root = path.join(parent, "app");
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(environment, "inspectBackendEnvironment").mockResolvedValue({
    python: { status: "ready", installation: python }, packageStatus: "ready", packageVersion: "0.1.8",
    tool: environment.backendScaffoldTool, ready: true,
  });
  vi.spyOn(installer, "installFrontendDependencies").mockResolvedValue("installed");
  vi.spyOn(installer, "installBackendDependencies").mockResolvedValue("installed");
});
afterEach(async () => {
  vi.restoreAllMocks();
  execute.mockClear();
  await rm(parent, { recursive: true, force: true, maxRetries: 3 });
});

it("generates a multi-Agent workspace, selects the frontend route and skips both installs", async () => {
  const spec = path.join(parent, "Agent 配置.yaml");
  await writeFile(spec, "first: {}\nsecond:\n  api_key: SECRET_SENTINEL\n");
  const backend = path.join(root, "backend");
  await runCreateCLI([root, "-y", "--backend-spec", spec, "--backend-agent", "second", "--backend-port", "8123", "--no-install"], {
    probeLatest: async () => undefined,
  });
  expect(execute).toHaveBeenCalledExactlyOnceWith(python.executable, [
    "-m", "za38_02_agent_core_cli", "generate", spec, "-o", backend, "--force",
  ], expect.objectContaining({ cwd: backend }), expect.any(Function));
  expect(JSON.parse(await readFile(path.join(root, "frontend/src/backend-connection.json"), "utf8"))).toEqual({
    endpoint: "/second/chat-agui", origin: "http://127.0.0.1:8123",
  });
  expect(JSON.parse(await readFile(path.join(root, ".agent-ui/workspace.json"), "utf8"))).toMatchObject({
    frontend: { directory: "frontend" }, backend: { directory: "backend" },
  });
  expect(installer.installBackendDependencies).not.toHaveBeenCalled();
  expect(installer.installFrontendDependencies).not.toHaveBeenCalled();
});

it("runs init and installs inside each project even when a newer backend CLI is available", async () => {
  const backend = path.join(root, "backend");
  await runCreateCLI([root, "--backend", "-y"], { probeLatest: async () => "0.1.9" });
  expect(execute).toHaveBeenCalledExactlyOnceWith(python.executable, [
    "-m", "za38_02_agent_core_cli", "init", backend,
  ], expect.objectContaining({ cwd: backend }), expect.any(Function));
  expect(installer.installBackendDependencies).toHaveBeenCalledWith(backend, "3.11");
  expect(installer.installFrontendDependencies).toHaveBeenCalledWith(path.join(root, "frontend"));
  expect(JSON.parse(await readFile(path.join(root, "frontend/src/backend-connection.json"), "utf8"))).toEqual({
    endpoint: "/chat-agui", origin: "http://127.0.0.1:8080",
  });
});

it("keeps the workspace and stops on cancellation before the frontend install", async () => {
  vi.mocked(installer.installBackendDependencies).mockResolvedValue("cancelled");
  await expect(runCreateCLI([root, "--backend", "-y"], { probeLatest: async () => undefined })).rejects.toThrow("已取消安装依赖");
  expect(installer.installFrontendDependencies).not.toHaveBeenCalled();
  await expect(readFile(path.join(root, ".agent-ui/workspace.json"), "utf8")).resolves.toContain("backend");
});

it("handles Windows pnpm entries with spaces, resolves PATH shims and reports missing pnpm", () => {
  const entry = "D:\\开发 工具\\pnpm.cjs";
  expect(installer.frontendInstallInvocation("win32", { npm_execpath: entry })).toEqual({ command: process.execPath, args: [entry, "install"] });
  const exe = "D:\\开发 工具\\pnpm.exe";
  expect(installer.frontendInstallInvocation("win32", { npm_execpath: exe })).toEqual({ command: exe, args: ["install"] });
  expect(installer.frontendInstallInvocation("win32", {}, () => false)).toBeUndefined();
  expect(installer.frontendInstallInvocation("win32", { Path: "C:\\bin" }, () => false)).toBeUndefined();
  expect(installer.frontendInstallInvocation(
    "win32",
    { Path: "C:\\Tools\\pnpm", PATHEXT: ".EXE;.CMD" },
    file => file === "C:\\Tools\\pnpm\\pnpm.exe",
  )).toEqual({ command: "C:\\Tools\\pnpm\\pnpm.exe", args: ["install"] });
  expect(installer.frontendInstallInvocation(
    "win32",
    { Path: "C:\\Users\\demo\\AppData\\Roaming\\npm", comspec: "C:\\Windows\\System32\\cmd.exe" },
    file => file === "C:\\Users\\demo\\AppData\\Roaming\\npm\\pnpm.cmd",
  )).toEqual({ command: "C:\\Windows\\System32\\cmd.exe", args: ["/d", "/c", "pnpm", "install"] });
});

it("prints exact project paths and installation hints when uv or pnpm is missing", async () => {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  vi.mocked(installer.installBackendDependencies).mockResolvedValue("missing");
  vi.mocked(installer.installFrontendDependencies).mockResolvedValue("missing");
  await expect(runCreateCLI([root, "--backend", "-y"], { probeLatest: async () => undefined })).rejects.toThrow("依赖安装未全部完成");
  const output = chunks.join("");
  expect(output).toContain(path.join(root, "backend"));
  expect(output).toContain("https://docs.astral.sh/uv/getting-started/installation/");
  expect(output).toContain(path.join(root, "frontend"));
  expect(output).toContain("npm install -g pnpm");
  expect(output).toContain("corepack enable");
  expect(output).not.toContain("yarn");
});

it("prints exact project paths when dependency installation fails", async () => {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  });
  vi.mocked(installer.installBackendDependencies).mockResolvedValue("failed");
  vi.mocked(installer.installFrontendDependencies).mockResolvedValue("failed");
  await expect(runCreateCLI([root, "--backend", "-y", "--locale", "en-US"], { probeLatest: async () => undefined }))
    .rejects.toThrow("dependency installation did not finish");
  const output = chunks.join("");
  expect(output).toContain(`Run uv sync in ${path.join(root, "backend")} to retry.`);
  expect(output).toContain(`Run pnpm install in ${path.join(root, "frontend")} to retry.`);
});

it.each(["init", "generate"])("keeps backend %s arguments unchanged when adding YST", async action => {
  const spec = path.join(parent, "源.yaml");
  await writeFile(spec, "solo: {}\n");
  const args = action === "init" ? ["--backend"] : ["--backend-spec", spec];
  for (const enabled of [false, true]) {
    const target = enabled ? root : root + "-plain";
    const backend = path.join(target, "backend");
    await runCreateCLI([target, ...args, "-y", "--no-install", "--backend-port", "8123",
      ...(enabled ? ["--auth", "yst-login", "--no-account"] : [])], { probeLatest: async () => undefined });
    expect(execute).toHaveBeenLastCalledWith(python.executable, [
      "-m", "za38_02_agent_core_cli", ...(action === "init" ? ["init", backend] : ["generate", spec, "-o", backend, "--force"]),
    ], expect.objectContaining({ cwd: backend }), expect.any(Function));
    const src = path.join(target, "frontend/src");
    const model = await readFile(path.join(src, "agent-ui/app-ui.json"), "utf8");
    expect(model.includes("yst-login")).toBe(enabled);
    expect(model).not.toContain("auth-account");
    expect(await readFile(path.join(src, "backend-connection.json"), "utf8")).toContain("127.0.0.1:8123");
  }
  expect(execute).toHaveBeenCalledTimes(2);
}, 30000);
