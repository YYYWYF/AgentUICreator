import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { scaffoldReactAgentUIProject } from "@za38.03/agent-ui-creator/project/dev";
import { AGENT_UI_MODES } from "@za38.03/agent-ui-creator/bootstrap";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

it("rejects a nonempty root even when it was reserved by the workspace", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 reserved root "));
  roots.push(parent);
  const root = path.join(parent, "project");
  await mkdir(root);
  await writeFile(path.join(root, "keep.txt"), "concurrent user content");
  await expect(scaffoldReactAgentUIProject({ projectRoot: root, mode: "platform", locale: "en-US", projectRootCreated: true })).rejects.toMatchObject({ code: "EEXIST" });
  expect(await readdir(root)).toEqual(["keep.txt"]);
});

it.each(AGENT_UI_MODES)("copies a complete Host and initializes only the %s shell without installing", async mode => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 frontend "));
  roots.push(parent);
  const root = path.join(parent, "agent-ui");
  await scaffoldReactAgentUIProject({ projectRoot: root, mode, locale: "en-US" });
  const files = await readdir(root);
  expect(files).toEqual(expect.arrayContaining(["package.json", "index.html", "tsconfig.json", "vite.config.ts", ".gitignore", "src"]));
  for (const absent of ["node_modules", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "pnpm-workspace.yaml"]) expect(files).not.toContain(absent);
  const metadata: unknown = JSON.parse(await readFile(path.join(root, ".agent-ui/project.json"), "utf8"));
  expect(metadata).toEqual({ sourceRoot: "src/agent-ui" });
  const shell = await readdir(path.join(root, "src/agent-ui/application/shell"));
  expect(shell.filter(file => file.endsWith("Shell.tsx"))).toEqual([mode[0]!.toUpperCase() + mode.slice(1) + "Shell.tsx"]);
  const manifest: unknown = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  expect(manifest).toMatchObject({
    scripts: { dev: "vite", "dev:creator": "agent-ui-creator --project . --config-root .", typecheck: expect.any(String), build: expect.any(String) },
    dependencies: { "@za38.03/agent-ui-plugins": expect.any(String) },
  });
  expect(await readFile(path.join(root, "src/App.tsx"), "utf8")).toBe(await readFile(new URL("../templates/agent-ui-host/src/App.tsx", import.meta.url), "utf8"));
  const mount = await readFile(path.join(root, "src/AgentMount.tsx"), "utf8");
  expect(mount).toContain('locale="en-US"');
  expect(mount).toContain('attachments={{ accept: "*", maxSizeBytes: Number.MAX_SAFE_INTEGER }}');
  expect(mount).not.toContain("attachmentAdapter=");
  expect(JSON.parse(await readFile(path.join(root, "src/backend-connection.json"), "utf8"))).toEqual({ endpoint: "/chat-agui" });
});

it("replaces only the chat endpoint, preserving history requests and exact proxy paths", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "za38 connection "));
  roots.push(parent);
  const before = path.join(parent, "before");
  const root = path.join(parent, "agent-ui");
  const connection = { endpoint: "/personal_agent", origin: "http://127.0.0.1:8765" };
  await scaffoldReactAgentUIProject({ projectRoot: before, mode: "embedded", locale: "zh-CN" });
  await scaffoldReactAgentUIProject({ projectRoot: root, mode: "embedded", locale: "zh-CN", creatorConfigRoot: "..", connection });
  expect(JSON.parse(await readFile(path.join(root, "src/backend-connection.json"), "utf8"))).toEqual(connection);
  expect(await readFile(path.join(root, "src/AgentMount.tsx"), "utf8")).toContain("endpoint={connection.endpoint}");
  for (const file of ["data-source.ts", "endpoint.ts"]) {
    const relative = "src/agent-ui/services/conversations/" + file;
    expect(await readFile(path.join(root, relative), "utf8")).toBe(await readFile(path.join(before, relative), "utf8"));
  }
});
