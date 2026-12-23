import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import os from "node:os";
import { afterEach, expect, test, vi } from "vitest";
import { inspectIntegrationHost, planIntegrationRecipe, applyIntegrationRecipe, verifyIntegrationRecipe } from "../src/project/integration-recipe";
import { handleUIOperatorRequest } from "../src/handler";
const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture(dependencies: Record<string, string> = { vue: "^3.5.0", vite: "^8.0.0" }) {
  const root = await mkdtemp(path.join(os.tmpdir(), "integration-recipe-")); roots.push(root);
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies }));
  await writeFile(path.join(root, "src/App.vue"), '<script setup lang="ts">\n</script>\n<template><main><h1>Host</h1></main></template>\n');
  await writeFile(path.join(root, "src/main.ts"), "// existing Host entry\n");
  await mkdir(path.join(root, "public"));
  await writeFile(path.join(root, "public/agent-ui.js"), "// compiled bundle\n" + " ".repeat(30_000));
  return root;
}
async function recipe(root: string) {
  const plan = await planIntegrationRecipe(root, { targetFile: "src/App.vue", moduleSpecifier: "/agent-ui.js" });
  if (plan.status !== "planned") throw new Error(plan.status);
  return plan.integrationRecipe;
}

test.each([2, 3])('loads public modules in Vue %s without a bundler import context', async major => {
  const root = await fixture({ vue: `^${major}.0.0`, '@vue/cli-service': '^5.0.0' });
  const plan = await recipe(root);
  const wrapper = plan.edits.find(edit => edit.file === 'src/components/AgentUIBridge.vue')!.after;
  expect(wrapper).not.toMatch(/import\s*\(|vite-ignore|webpackIgnore/);
  const script = wrapper.match(/<script>([\s\S]*?)<\/script>/)![1]!;
  const component = new Function(script.replace('export default', 'return'))();
  let registered = false;
  vi.stubGlobal('customElements', { get: () => registered ? class {} : undefined });
  const append = vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    const script = nodes[0] as HTMLScriptElement;
    expect(script.type).toBe('module');
    expect(new URL(script.src).pathname).toBe('/agent-ui.js');
    queueMicrotask(() => { registered = true; script.onload!(new Event('load')); });
  });
  const container = document.createElement('div');
  const host = { $refs: { container }, $emit: vi.fn() };
  await component.mounted.call(host);
  expect(container.querySelector('agent-ui')).not.toBeNull();
  expect(host.$emit).not.toHaveBeenCalled();
  await component.mounted.call({ $refs: { container: document.createElement('div') }, $emit: vi.fn() });
  expect(append).toHaveBeenCalledTimes(1);
});

test('reports native module load failures and permits a later retry', async () => {
  const root = await fixture();
  const plan = await recipe(root);
  const wrapper = plan.edits.find(edit => edit.file === 'src/components/AgentUIBridge.vue')!.after;
  const component = new Function(wrapper.match(/<script>([\s\S]*?)<\/script>/)![1]!.replace('export default', 'return'))();
  let registered = false;
  vi.stubGlobal('customElements', { get: () => registered ? class {} : undefined });
  const append = vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    const script = nodes[0] as HTMLScriptElement;
    queueMicrotask(() => { script.onerror!(new Event('error')); });
  });
  const host = { $refs: { container: document.createElement('div') }, $emit: vi.fn() };
  await component.mounted.call(host);
  expect(host.$emit).toHaveBeenCalledWith('agent-error', expect.objectContaining({ code: 'AGENT_UI_MODULE_LOAD_ERROR' }));
  expect(host.$refs.container.children).toHaveLength(0);
  append.mockImplementation((...nodes) => {
    const script = nodes[0] as HTMLScriptElement;
    expect(new URL(script.src).searchParams.get('__agent_ui_retry')).toBe('1');
    queueMicrotask(() => { registered = true; script.onload!(new Event('load')); });
  });
  await component.mounted.call(host);
  expect(host.$refs.container.querySelector('agent-ui')).not.toBeNull();
});
test("guide is read-only, exposes facts and requires an explicit target", async () => {
  const root = await fixture();
  const before = await relativeEntries(root);
  expect(await planIntegrationRecipe(root)).toMatchObject({ status: "target-required", host: { framework: "vue", frameworkVersion: "^3.5.0", toolchain: "vite", entryFile: "src/main.ts", candidates: ["src/App.vue"] } });
  const result = await handleUIOperatorRequest({ operation: "plan_agent_ui_integration", input: { targetFile: "src/App.vue", moduleSpecifier: "/agent-ui.js" } }, root);
  expect(result.ok).toBe(true);
  expect(await relativeEntries(root)).toEqual(before);
});
test("guide, apply, repeated apply and manual verification consume identical edits", async () => {
  const root = await fixture(); const planned = await recipe(root);
  expect(planned.options.locale).toBeUndefined();
  expect(planned.options.theme).toBeUndefined();
  const explicit = await planIntegrationRecipe(root, { targetFile: "src/App.vue", locale: "en-US", theme: "dark" });
  expect(explicit).toMatchObject({ status: "planned", integrationRecipe: { options: { locale: "en-US", theme: "dark" } } });
  expect((await verifyIntegrationRecipe(root, planned)).status).toBe("failed");
  expect(await applyIntegrationRecipe(root, planned)).toMatchObject({ status: "passed", changedPaths: ["src/components/AgentUIBridge.vue", "src/App.vue"] });
  expect(await applyIntegrationRecipe(root, planned)).toMatchObject({ status: "passed", changedPaths: [] });
  expect(await readFile(path.join(root, "src/main.ts"), "utf8")).toBe("// existing Host entry\n");
  const manual = await fixture(); const manualRecipe = await recipe(manual);
  for (const edit of manualRecipe.edits) { await mkdir(path.dirname(path.join(manual, edit.file)), { recursive: true }); await writeFile(path.join(manual, edit.file), edit.after); }
  expect((await verifyIntegrationRecipe(manual, manualRecipe)).status).toBe("passed");
});
test("stale targets, tampered edits and unresolved modules cannot cause partial writes", async () => {
  const root = await fixture(); const planned = await recipe(root);
  await writeFile(path.join(root, "src/App.vue"), "user edit");
  await expect(applyIntegrationRecipe(root, planned)).rejects.toMatchObject({ code: "INTEGRATION_FILE_CONFLICT" });
  expect(await readdir(path.join(root, "src"))).toEqual(["App.vue", "main.ts"]);
  const fresh = await fixture(); const edited = await recipe(fresh);
  edited.edits[0]!.after = "arbitrary code";
  await expect(applyIntegrationRecipe(fresh, edited)).rejects.toMatchObject({ code: "INTEGRATION_RECIPE_INVALID" });
  const missing = await planIntegrationRecipe(fresh, { targetFile: "src/App.vue", moduleSpecifier: "/missing.js" });
  if (missing.status !== "planned") throw new Error(missing.status);
  await expect(applyIntegrationRecipe(fresh, missing.integrationRecipe)).rejects.toMatchObject({ code: "INTEGRATION_COMPILED_MODULE_REQUIRED" });
});
async function installReact(root: string, version: string) {
  const directory = path.join(root, "node_modules", "react");
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "package.json"), JSON.stringify({ name: "react", version }));
}

test("uses installed React before the declared range in either direction", async () => {
  const root = await fixture({ react: "^17.0.0" });
  await installReact(root, "18.3.1");
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({
    framework: "react", frameworkVersion: "18.3.1", recommendedResource: "canonical-react",
  });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "^19.0.0" } }));
  await installReact(root, "17.0.2");
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({
    framework: "react", frameworkVersion: "17.0.2", recommendedResource: "web-component-bridge",
  });
});

test("only uses declarations that distinguish direct and bridge integration", async () => {
  for (const react of ["*", ">=16", "workspace:*", "latest"]) {
    await expect(inspectIntegrationHost(await fixture({ react }))).resolves.toMatchObject({ framework: "legacy" });
  }
  await expect(inspectIntegrationHost(await fixture({ react: "^18.2.0" }))).resolves.toMatchObject({
    framework: "react", frameworkVersion: "^18.2.0", recommendedResource: "canonical-react",
  });
});

test("detects hoisted React for Umi without inferring a runtime from type declarations", async () => {
  const root = await fixture({ umi: "4.4.6", "@types/react": "^18.0.0" });
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({ framework: "legacy" });
  await installReact(root, "18.3.1");
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({
    framework: "react", frameworkVersion: "18.3.1", recommendedResource: "canonical-react",
  });
  await mkdir(path.join(root, ".agent-ui"));
  await writeFile(path.join(root, ".agent-ui", "producer.json"), JSON.stringify({ schemaVersion: 1, producerRoot: "agent-ui" }));
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({ recommendedResource: "web-component-bridge" });
});

test("installed React does not supersede Vue, Nuxt or plain HTML", async () => {
  const root = await fixture();
  await installReact(root, "19.1.1");
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({ framework: "vue", frameworkVersion: "^3.5.0" });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: { nuxt: "4" } }));
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({ framework: "nuxt", recommendedResource: "unsupported" });
  await rm(path.join(root, "package.json"));
  await expect(inspectIntegrationHost(root)).resolves.toMatchObject({ framework: "html", recommendedResource: "web-component-bridge" });
});

test("React stays canonical, Nuxt unsupported, symlink and unknown target rejected", async () => {
  expect((await planIntegrationRecipe(await fixture({ react: "19" }))).status).toBe("canonical-react");
  expect((await planIntegrationRecipe(await fixture({ vue: "3", nuxt: "4" }))).status).toBe("unsupported");
  const root = await fixture();
  await expect(planIntegrationRecipe(root, { targetFile: "../App.vue" })).rejects.toMatchObject({ code: "INTEGRATION_TARGET_NOT_DISCOVERED" });
  await symlink(path.join(root, "public"), path.join(root, "src/components"));
  await expect(recipe(root)).rejects.toMatchObject({ code: "INTEGRATION_SYMLINK_UNSUPPORTED" });
});
test("plain HTML recipe uses the same config and resolved public ESM", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "integration-html-")); roots.push(root);
  await writeFile(path.join(root, "agent-ui.js"), "export {};\n");
  await writeFile(path.join(root, "index.html"), "<html><body><h1>Host</h1></body></html>");
  const plan = await planIntegrationRecipe(root, { targetFile: "index.html", moduleSpecifier: "/agent-ui.js", locale: "zh-CN" });
  if (plan.status !== "planned") throw new Error(plan.status);
  expect((await applyIntegrationRecipe(root, plan.integrationRecipe)).status).toBe("passed");
});
test("Vue CLI gets a Vue 2 lifecycle wrapper without React or setup syntax", async () => {
  const root = await fixture({ vue: "^2.7.0", "@vue/cli-service": "^5.0.0" });
  await writeFile(path.join(root, "src/App.vue"), "<template><main><h1>Host</h1></main></template>\n");
  const planned = await recipe(root);
  expect(planned.host.toolchain).toBe("vue-cli");
  expect(planned.edits[0]!.after).toContain("beforeDestroy()");
  expect(planned.edits[1]!.after).not.toContain("<script setup>");
  expect((await applyIntegrationRecipe(root, planned)).status).toBe("passed");
});

test("a missing static asset requires building the local producer, with no default package fallback", async () => {
  const root = await fixture();
  await rm(path.join(root, "public"), { recursive: true });
  const before = await readdir(path.join(root, "src"));
  expect(await planIntegrationRecipe(root, { targetFile: "src/App.vue" })).toMatchObject({ status: "module-required" });
  expect(await readdir(path.join(root, "src"))).toEqual(before);
});

test("React 16 gets a DOM bridge and retains its dependency manifest", async () => {
  const root = await fixture({ react: "16.14.0", "react-dom": "16.14.0" });
  await writeFile(path.join(root, "src/App.jsx"), "import React from 'react';\nexport default function App() { return <main><h1>Host</h1></main>; }\n");
  const manifest = await readFile(path.join(root, "package.json"), "utf8");
  const plan = await planIntegrationRecipe(root, { targetFile: "src/App.jsx" });
  if (plan.status !== "planned") throw new Error(plan.status);
  expect(plan.integrationRecipe.edits[0]!.after).toContain("extends React.Component");
  expect(plan.integrationRecipe.edits[0]!.after).toContain("element.config");
  expect(plan.integrationRecipe.edits[0]!.after).not.toContain("agent-ui-web-component");
  expect(await applyIntegrationRecipe(root, plan.integrationRecipe)).toMatchObject({ status: "passed" });
  expect(await readFile(path.join(root, "package.json"), "utf8")).toBe(manifest);
  expect(await readFile(path.join(root, "src/App.jsx"), "utf8")).toContain("<AgentUIBridge />");
});

async function relativeEntries(root: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(path.join(root, ...prefix.split("/")), { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    files.push(relative);
    if (entry.isDirectory()) files.push(...await relativeEntries(root, relative));
  }
  return files.sort();
}
