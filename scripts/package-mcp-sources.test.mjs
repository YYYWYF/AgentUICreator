import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listMcpSources, packageMcpSources } from "../packages/creator/scripts/package-mcp-sources.mjs";
import { listPackageFiles, logicalRelativePath } from "./package-build-integrity.mjs";

test("MCP sources preserve canonical files without Git, generated views or stale copies", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "MCP 源码 "));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(file, bytes = file) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  const source = "src/plugins/card/adapters/project/入口.tsx";
  const view = "resources/registry/items/plugin/card/files/index.tsx";
  await put("packages/plugins/source-layout.json", JSON.stringify({ schemaVersion: 1, files: [{ source, view }] }));
  const expected = [
    ...["core", "renderer", "runtime", "plugins"].flatMap(id => [`packages/${id}/src/index.ts`, `packages/${id}/package.json`]),
    `packages/plugins/${source}`, "packages/plugins/THIRD_PARTY_NOTICES.md",
    "packages/plugins/src/plugins/a2ui/adapters/component.tsx", "packages/runtime/src/plugin-api/a2ui.ts",
    "packages/plugins/resources/registry/items/plugin/a2ui/item.json",
    "packages/plugins/resources/SOURCE_THIRD_PARTY_NOTICES.md", "packages/plugins/resources/图片 1.png",
    "packages/creator/templates/agent-ui-host/gitignore",
    ...["platform", "assistant", "embedded"].map(mode => `packages/creator/operator/presets/${mode}/app-ui.json`),
  ].sort();
  for (const file of expected) await put(file);
  await put(`packages/plugins/${source}`, "export const text = '测试';\r\n");
  await put("packages/plugins/resources/图片 1.png", Buffer.from([0, 255, 128]));
  for (const file of [
    `packages/plugins/${view}`, "packages/plugins/src/internal/vendor-generated/file.ts",
    "packages/plugins/src/plugins/card/upstream/card.tsx", "packages/plugins/resources/README.md",
    "packages/runtime/src/experimental/a2ui.ts", "packages/plugins/resources/registry/items/integration/a2ui/item.json",
    "packages/core/src/.env", "packages/core/src/index.test.ts", "packages/core/src/tests/check.ts",
    "packages/creator/operator/src/handler.ts", "packages/creator/src/agent/index.ts", "examples/demo/src/index.ts",
  ]) await put(file);
  const drive = "C:\\工程 文件";
  for (const file of await listMcpSources(root)) {
    assert.equal(logicalRelativePath(drive, path.win32.join(drive, file), path.win32), file);
  }
  await put("packages/core/src/obsolete.ts");
  await put("packages/creator/dist/cli.js");
  await packageMcpSources(root);
  await rm(path.join(root, "packages/core/src/obsolete.ts"));
  const { target, count } = await packageMcpSources(root);
  assert.equal(target, path.join(root, "packages/creator/dist/mcp-sources"));
  assert.equal(count, expected.length);
  assert.deepEqual((await listPackageFiles(target)).sort(), expected);
  for (const file of expected) {
    assert.deepEqual(await readFile(path.join(target, file)), await readFile(path.join(root, file)));
  }
  await readFile(path.join(root, "packages/creator/dist/cli.js"));
});
