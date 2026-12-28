import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { readAgentUIProjectConfig } from "../src/project/project-mode";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function project(shells?: string[]) {
  const root = await mkdtemp(path.join(tmpdir(), "登录 Host "));
  roots.push(root);
  const meta = path.join(root, ".agent-ui");
  await mkdir(meta);
  const config = { sourceRoot: "src/agent-ui" };
  await writeFile(path.join(meta, "project.json"), JSON.stringify(config));
  if (shells) {
    const items = Object.fromEntries(shells.map(id => ["foundation/shell-" + id, {}]));
    await writeFile(path.join(meta, "source-lock.json"), JSON.stringify({ ...config, items }));
  }
  return root;
}

it.each(["platform", "assistant", "embedded"])("resolves a single %s shell from project provenance", async mode => {
  const root = await project([mode]);
  expect((await readAgentUIProjectConfig(root)).config.mode).toBe(mode);
});

it("never infers standalone from missing, ambiguous or unknown shells", async () => {
  for (const shells of [undefined, ["platform", "assistant"], ["other"]]) {
    const root = await project(shells);
    await expect(readAgentUIProjectConfig(root)).rejects.toThrow();
  }
});
