import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readSourceLayout } from "../../plugins/scripts/materialize-plugin-sources.mjs";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const owners = ["core", "renderer", "runtime", "plugins"];
const directories = [
  ...owners.map(owner => `packages/${owner}/src`),
  "packages/plugins/resources",
  "packages/creator/templates/agent-ui-host",
];
const skipped = new Set([
  "node_modules", "dist", "tests", "__tests__", "docs", "coverage", "test-results", "playwright-report",
  "upstream", "vendor-generated", "adapters-generated", "experimental",
]);

// Use canonical files even when temporary Plugin views have been materialized.
export async function listMcpSources(root = repository) {
  const layout = await readSourceLayout(path.join(root, "packages", "plugins"));
  const views = new Set(layout.files.map(entry => `packages/plugins/${entry.view}`));
  const files = [
    ...owners.map(owner => `packages/${owner}/package.json`),
    "packages/plugins/THIRD_PARTY_NOTICES.md",
    "packages/plugins/resources/SOURCE_THIRD_PARTY_NOTICES.md",
    ...["platform", "assistant", "embedded"].map(mode => `packages/creator/operator/presets/${mode}/app-ui.json`),
  ];
  async function visit(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const name = entry.name;
      const file = path.posix.join(directory, name);
      // Only the legacy integration is deferred. The public A2UI Plugin ships as source.
      if (name.startsWith(".") || skipped.has(name) || file.endsWith("/integration/a2ui") || views.has(file)) continue;
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && !/\.(?:mdx?|deferred|tsbuildinfo|tgz|map|(?:test|spec)\.[cm]?[jt]sx?)$/iu.test(name)) {
        files.push(file);
      }
    }
  }
  for (const directory of directories) await visit(directory);
  return files.sort();
}

export async function packageMcpSources(root = repository) {
  const files = await listMcpSources(root);
  const target = path.join(root, "packages", "creator", "dist", "mcp-sources");
  await rm(target, { recursive: true, force: true });
  for (const file of files) {
    const destination = path.join(target, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(root, file), destination);
  }
  return { target, count: files.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { target, count } = await packageMcpSources();
  console.log(`Copied ${count} MCP source files to ${target}`);
}
