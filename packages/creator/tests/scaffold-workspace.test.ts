import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { scaffoldReactAgentUIProject, ScaffoldReactProjectInput } from "@za38.03/agent-ui-creator/project/dev";
import { createWorkspace, resolveWorkspaceLayout, type CreateWorkspaceInput, type BackendScaffoldAdapter } from "../src/scaffold/create-workspace.js";

const roots: string[] = [];
async function input(): Promise<CreateWorkspaceInput> {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 空间 "));
  roots.push(parent);
  return { projectRoot: path.join(parent, "工程"), frontend: "agent-ui", template: "embedded", locale: "zh-CN", readme: "Agent UI\n" };
}
const frontend = () => vi.fn<typeof scaffoldReactAgentUIProject>(async (options: ScaffoldReactProjectInput) => {
  if (!options.projectRootCreated) await mkdir(options.projectRoot);
  return { projectRoot: options.projectRoot };
});
const backend: BackendScaffoldAdapter = { create: async root => {
  const configPath = path.join(root, "my.yaml");
  await writeFile(configPath, "personal_agent:\n  model:\n    host: https://model.invalid/chat/completions\n");
  return { configPath, origin: "http://127.0.0.1:8765" };
} };
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe("za38 workspace creation", () => {
  it("generates only the frontend directly at the target root", async () => {
    const options = await input();
    const createFrontend = frontend();
    const result = await createWorkspace(options, { frontend: createFrontend });
    expect(createFrontend).toHaveBeenCalledWith({ projectRoot: options.projectRoot, mode: "embedded", locale: "zh-CN", creatorConfigRoot: ".", projectRootCreated: true });
    expect(await readdir(options.projectRoot)).toEqual([".agent-ui", ".gitignore", "README.md"]);
    expect(JSON.parse(await readFile(path.join(options.projectRoot, ".agent-ui/workspace.json"), "utf8"))).toMatchObject({ frontend: { type: "agent-ui", directory: ".", template: "embedded" }, backend: null });
    expect(result.frontend?.projectRoot).toBe(options.projectRoot);
    expect(result.backend).toBeUndefined();
  });
  it("rejects existing directories without changing their contents", async () => {
    const options = await input();
    await mkdir(options.projectRoot);
    await writeFile(path.join(options.projectRoot, "keep.txt"), "existing user file");
    const createFrontend = frontend();
    await expect(createWorkspace(options, { frontend: createFrontend })).rejects.toMatchObject({ code: "EEXIST" });
    expect(createFrontend).not.toHaveBeenCalled();
    expect(await readdir(options.projectRoot)).toEqual(["keep.txt"]);
  });
  it("does not create an empty workspace when no template can run", async () => {
    const options = { ...await input(), frontend: "none" as const };
    await expect(createWorkspace(options)).rejects.toThrow("ZA38_NO_TEMPLATE");
    await expect(readdir(options.projectRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("separates both projects into frontend/backend and preserves the chat connection", async () => {
    const options = await input();
    const createFrontend = frontend();
    const result = await createWorkspace({ ...options, readme: layout => "Frontend: " + layout.frontend?.directory }, { frontend: createFrontend, backend });
    expect(createFrontend).toHaveBeenCalledWith({
      projectRoot: path.join(options.projectRoot, "frontend"), mode: "embedded", locale: "zh-CN", creatorConfigRoot: "..",
      connection: { endpoint: "/personal_agent/chat-agui", origin: "http://127.0.0.1:8765" },
    });
    expect(result.backend?.projectRoot).toBe(path.join(options.projectRoot, "backend"));
    expect(await readdir(options.projectRoot)).toEqual([".agent-ui", ".gitignore", "README.md", "backend", "frontend"]);
    expect(JSON.parse(await readFile(path.join(options.projectRoot, ".agent-ui/workspace.json"), "utf8"))).toMatchObject({ frontend: { directory: "frontend" }, backend: { directory: "backend" } });
    expect(await readFile(path.join(options.projectRoot, "README.md"), "utf8")).toBe("Frontend: frontend");
  });
  it("generates only the backend at the target root and preserves its ignore/readme files", async () => {
    const options = { ...await input(), frontend: "none" as const };
    const createFrontend = frontend();
    const result = await createWorkspace(options, { frontend: createFrontend, backend: { create: async root => {
      expect(root).toBe(options.projectRoot);
      await writeFile(path.join(root, ".gitignore"), "backend-ignore\n");
      await writeFile(path.join(root, "README.md"), "backend-readme\n");
      return backend.create(root);
    } } });
    expect(createFrontend).not.toHaveBeenCalled();
    expect(result.frontend).toBeUndefined();
    expect(result.backend?.projectRoot).toBe(options.projectRoot);
    expect(await readdir(options.projectRoot)).toEqual([".agent-ui", ".gitignore", "README.md", "my.yaml"]);
    expect(await readFile(path.join(options.projectRoot, ".gitignore"), "utf8")).toBe("backend-ignore\n");
    expect(await readFile(path.join(options.projectRoot, "README.md"), "utf8")).toBe("backend-readme\n");
    expect(JSON.parse(await readFile(path.join(options.projectRoot, ".agent-ui/workspace.json"), "utf8"))).toMatchObject({ frontend: null, backend: { directory: "." } });
  });
  it("uses separate Host records and workspace-root Creator configuration for both projects", async () => {
    const options = await input();
    const result = await createWorkspace(options, { backend });
    const root = path.join(options.projectRoot, "frontend");
    expect(result.frontend?.projectRoot).toBe(root);
    expect(JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))).toMatchObject({ scripts: { "dev:creator": "agent-ui-creator --project . --config-root .." } });
    expect(JSON.parse(await readFile(path.join(root, ".agent-ui/project.json"), "utf8"))).toEqual({ sourceRoot: "src/agent-ui" });
    expect(JSON.parse(await readFile(path.join(root, "src/backend-connection.json"), "utf8"))).toEqual({ endpoint: "/personal_agent/chat-agui", origin: "http://127.0.0.1:8765" });
    await expect(readFile(path.join(options.projectRoot, ".agent-ui/project.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("reads an explicitly supplied YAML before writing and passes only the endpoint", async () => {
    const options = await input();
    const configPath = path.join(path.dirname(options.projectRoot), "my.yaml");
    await writeFile(configPath, "personal_agent:\n  model:\n    api_key: SECRET_SENTINEL\n");
    const createFrontend = frontend();
    await createWorkspace({ ...options, backendConfigPath: configPath }, { frontend: createFrontend });
    expect(createFrontend.mock.calls[0]?.[0].connection).toEqual({ endpoint: "/personal_agent/chat-agui" });
    expect(await readdir(options.projectRoot)).not.toContain("my.yaml");
  });
  it("leaves no directory when an ambiguous backend configuration is supplied", async () => {
    const options = await input();
    const configPath = path.join(path.dirname(options.projectRoot), "my.yaml");
    await writeFile(configPath, "first: {}\nsecond: {}\n");
    await expect(createWorkspace({ ...options, backendConfigPath: configPath })).rejects.toMatchObject({ code: "ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS" });
    await expect(readdir(options.projectRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("preserves partial files when generation fails", async () => {
    const options = await input();
    const createFrontend: typeof scaffoldReactAgentUIProject = async (frontendOptions: ScaffoldReactProjectInput) => {
      await writeFile(path.join(frontendOptions.projectRoot, "package.json"), "{}");
      throw new Error("GENERATION_FAILED");
    };
    await expect(createWorkspace(options, { frontend: createFrontend })).rejects.toThrow("GENERATION_FAILED");
    expect(await readFile(path.join(options.projectRoot, "package.json"), "utf8")).toBe("{}");
    await expect(readFile(path.join(options.projectRoot, ".agent-ui/workspace.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("portable project layout", () => {
  it("resolves a standalone frontend with native Windows paths and local Creator configuration", () => {
    expect(resolveWorkspaceLayout("C:\\work\\演示 app", true, false, path.win32)).toEqual({
      projectRoot: "C:\\work\\演示 app",
      frontend: { directory: ".", projectRoot: "C:\\work\\演示 app", creatorConfigRoot: "." },
      backend: null,
    });
  });
  it("resolves a standalone backend without adding a backend directory on Windows", () => {
    expect(resolveWorkspaceLayout("D:\\work\\backend", false, true, path.win32)).toMatchObject({
      frontend: null, backend: { directory: ".", projectRoot: "D:\\work\\backend" },
    });
  });
  it("uses frontend/backend children and portable records for a Windows UNC workspace", () => {
    expect(resolveWorkspaceLayout("\\\\server\\share\\演示 app", true, true, path.win32)).toEqual({
      projectRoot: "\\\\server\\share\\演示 app",
      frontend: { directory: "frontend", projectRoot: "\\\\server\\share\\演示 app\\frontend", creatorConfigRoot: ".." },
      backend: { directory: "backend", projectRoot: "\\\\server\\share\\演示 app\\backend" },
    });
  });
});

it("only forwards login settings to the frontend and preserves backend fixture bytes", async () => {
  const files = [];
  for (const enabled of [false, true]) {
    const options = await input();
    const createFrontend = frontend();
    await createWorkspace({ ...options, template: "platform", ...(enabled ? { ystLogin: { account: true } } : {}) },
      { frontend: createFrontend, backend });
    expect(createFrontend.mock.calls[0]?.[0].ystLogin).toEqual(enabled ? { account: true } : undefined);
    const folder = path.join(options.projectRoot, "backend");
    expect(await readdir(folder)).toEqual(["my.yaml"]);
    files.push(await readFile(path.join(folder, "my.yaml")));
  }
  expect(files[0]).toEqual(files[1]);
});
