import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";

const execute = promisify(execFile);
const roots: string[] = [];
const bin = (name: "za38-cli" | "cli") => fileURLToPath(new URL("../dist/" + name + ".js", import.meta.url));
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

it("preserves the original frontend CLI without adding a create command or forwarding namespace", async () => {
  const original = await execute(process.execPath, [bin("cli"), "--help"]);
  expect(original.stdout).toContain("agent-ui-creator --message");
  expect(original.stdout).not.toContain("za38 create");
  const general = await execute(process.execPath, [bin("za38-cli"), "--help"]);
  expect(general.stdout).not.toContain("za38 create");
  const explicit = await execute(process.execPath, [bin("za38-cli"), "create", "--help"]);
  expect(explicit.stdout).toContain("za38 create");
  expect(explicit.stdout).toContain("--python");
  await expect(execute(process.execPath, [bin("cli"), "create", "unused"])).rejects.toMatchObject({ code: 1 });
  await expect(execute(process.execPath, [bin("za38-cli"), "agent-ui-creator", "--help"])).rejects.toMatchObject({ code: 1 });
});

it.each([{ name: "both", flags: [] }, { name: "backend only", flags: ["--frontend", "none"] }])("checks backend prerequisites without creating files: $name", async ({ flags }) => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 cli "));
  roots.push(parent);
  await expect(execute(process.execPath, [bin("za38-cli"), "create", path.join(parent, "app"), "--backend", ...flags, "--locale", "en-US"], {
    env: { ...process.env, PATH: "", VIRTUAL_ENV: "", CONDA_PREFIX: "", ZA38_PYTHON: "" },
  })).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringMatching(/No usable Python found[\s\S]*Backend package: za38-02-agent-core-cli[\s\S]*Backend creation command: Pending/),
    stderr: expect.stringContaining("No project files were created"),
  });
  expect(await readdir(parent)).toEqual([]);
});

it("reports an invalid explicit interpreter without probing a fallback or recommending reinstallation", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 cli "));
  roots.push(parent);
  const missing = path.join(parent, "missing python");
  await expect(execute(process.execPath, [bin("za38-cli"), "create", path.join(parent, "app"), "--backend", "--python", missing, "--locale", "en-US"], {
    env: { ...process.env, ZA38_PYTHON: "unused-override" },
  })).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining(`The requested interpreter (${missing})`),
    stderr: expect.stringContaining("No project files were created"),
  });
  expect(await readdir(parent)).toEqual([]);
});

it.each([{ name: "default", flags: [] }, { name: "explicit frontend", flags: ["--frontend", "agent-ui"] }])("creates a frontend without backend checks or installation: $name", async ({ flags }) => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 cli "));
  roots.push(parent);
  const target = path.join(parent, "应用");
  const yaml = path.join(parent, "backend.yaml");
  await writeFile(yaml, "personal_agent:\n  model:\n    host: https://model.invalid/chat/completions\n    api_key: SECRET_SENTINEL\n");
  const result = await execute(process.execPath, [bin("za38-cli"), "create", target, ...flags, "--no-install", "--template", "assistant", "--backend-config", yaml, "--locale", "en-US"], {
    env: { ...process.env, PATH: "", npm_config_registry: "http://127.0.0.1:1" }, timeout: 30_000,
  });
  expect(result.stdout).not.toContain("Python");
  expect(result.stdout).not.toContain("Backend package:");
  expect(result.stdout).toContain("/personal_agent/chat-agui");
  expect(result.stdout).not.toContain("SECRET_SENTINEL");
  const root = target;
  expect(await readdir(root)).toEqual(expect.arrayContaining(["package.json", "vite.config.ts", "tsconfig.json", "index.html", "src"]));
  expect(await readdir(root)).not.toContain("frontend");
  expect(await readdir(root)).not.toContain("agent-ui");
  expect(JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))).toMatchObject({ scripts: { "dev:creator": "agent-ui-creator --project . --config-root ." } });
  expect(JSON.parse(await readFile(path.join(root, ".agent-ui/workspace.json"), "utf8"))).toMatchObject({ frontend: { directory: "." } });
  expect(JSON.parse(await readFile(path.join(root, ".agent-ui/project.json"), "utf8"))).toEqual({ sourceRoot: "src/agent-ui" });
  expect(await readFile(path.join(root, "README.md"), "utf8")).toContain("`src/backend-connection.json`");
  expect(await readFile(path.join(root, ".agent-ui/.gitignore"), "utf8")).toContain("creator/");
  expect(await readFile(path.join(root, ".gitignore"), "utf8")).toBe(await readFile(new URL("../templates/agent-ui-host/gitignore", import.meta.url), "utf8"));
  expect(JSON.parse(await readFile(path.join(root, "src/backend-connection.json"), "utf8"))).toEqual({ endpoint: "/personal_agent/chat-agui" });
  await expect(readdir(path.join(root, "node_modules"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(path.join(root, "package-lock.json"))).rejects.toMatchObject({ code: "ENOENT" });
});
