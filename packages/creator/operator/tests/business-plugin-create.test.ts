// @vitest-environment node
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { businessPluginFiles, businessTemplates, inspectBusinessPluginIds, planBusinessPluginCreation } from "../src/project/business-plugin-create";
import { exportBusinessPlugin, listBusinessPlugins, planBusinessPluginInstall } from "../src/project/business-plugin";

const host = fileURLToPath(new URL("../../../../examples/creator-assistant-host/", import.meta.url));
async function copyHost(root: string) {
  for (const file of ["src", ".agent-ui", "tsconfig.json"]) {
    await cp(path.join(host, file), path.join(root, file), { recursive: true });
  }
  await writeFile(path.join(root, "package.json"), "{}");
  await symlink(path.join(host, "node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
}

it("registers all five templates without build scripts, layout edits or automatic activation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 创建 "));
  try {
    const target = path.join(root, "target");
    await Promise.all([copyHost(root), copyHost(target)]);
    const layout = "src/agent-ui/app-ui.json";
    const registry = "src/agent-ui/plugins/registry.generated.ts";
    const before = await readFile(path.join(root, layout));
    const initial = await readFile(path.join(root, registry));
    for (const template of businessTemplates) {
      const pluginId = "my-" + template;
      const plan = await planBusinessPluginCreation(root, { pluginId, template });
      await plan.apply();
      const plugin = await exportBusinessPlugin(root, pluginId);
      const placement = plugin.composition.instances[0]!.placement;
      expect(placement.type).toBe(template === "action" ? "plugin_slot" :
        template === "message" || template === "service" ? "application" : "none");
      const dest = await planBusinessPluginInstall(target, { pluginId, placement, files: plugin.files });
      await dest.apply();
    }
    const available = await listBusinessPlugins(root);
    expect(available.filter(item => item.pluginId.startsWith("my-") && item.status === "unplaced")).toHaveLength(5);
    expect(await readFile(path.join(root, layout))).toEqual(before);
    expect(await readFile(path.join(root, registry))).not.toEqual(initial);
    const installed = JSON.parse(await readFile(path.join(target, layout), "utf8"));
    expect(installed.applicationPlugins.map((item: { pluginId: string }) => item.pluginId)).toEqual(expect.arrayContaining(["my-message", "my-service"]));
    expect(JSON.stringify(installed)).toContain("my-action");
    expect(JSON.stringify(installed)).not.toContain("my-view");
    await mkdir(path.join(root, "src/agent-ui/plugins/taken"));
    await symlink(path.join(root, "src/agent-ui/plugins/does-not-exist"), path.join(root, "src/agent-ui/plugins/dangling"));
    const inspectId = await inspectBusinessPluginIds(root);
    expect(inspectId("composer")).toBe("official");
    expect(inspectId("taken")).toBe("occupied");
    expect(inspectId("dangling")).toBe("occupied");
    expect(inspectId("my-view")).toBe("occupied");
    expect(inspectId("my-view-2")).toBeUndefined();
    // An ID can become occupied between the prompt and final planning.
    await mkdir(path.join(root, "src/agent-ui/plugins/my-view-2"));
    await expect(planBusinessPluginCreation(root, { pluginId: "my-view-2", template: "view" }))
      .rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
    for (const pluginId of ["composer", "taken", "my-view", "../outside"]) {
      await expect(planBusinessPluginCreation(root, { pluginId, template: "view" })).rejects.toThrow();
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it.each(businessTemplates)("omits locales by default for %s and generates them only with withLocales", template => {
  const plain = businessPluginFiles({ pluginId: "my-plugin", template });
  const entry = template === "service" ? "index.ts" : "index.tsx";
  const plainText = Buffer.from(plain.get(entry)!).toString();
  expect(plain.has("locales/messages.ts")).toBe(false);
  expect(plain.has("locales/zh-CN.json")).toBe(false);
  expect(plain.has("locales/en-US.json")).toBe(false);
  expect(plainText).not.toContain("useLocaleCode");

  if (template === "service") {
    expect(() => businessPluginFiles({ pluginId: "my-plugin", template, withLocales: true }))
      .toThrow("BUSINESS_PLUGIN_TEMPLATE_INVALID");
    return;
  }
  const localized = businessPluginFiles({ pluginId: "my-plugin", template, withLocales: true });
  const localizedText = Buffer.from(localized.get("index.tsx")!).toString();
  expect(localized.has("locales/messages.ts")).toBe(true);
  expect(localized.has("locales/zh-CN.json")).toBe(true);
  expect(localized.has("locales/en-US.json")).toBe(true);
  expect(localizedText).toContain("useLocaleCode");
  expect(localizedText).toContain("./locales/messages");
});

it.each(businessTemplates)("generates an npm adapter for %s with a public named import", template => {
  const files = businessPluginFiles({ pluginId: "my-plugin", template, npm: "@team/components", member: "PublicAPI" });
  const text = Buffer.from(files.get(template === "service" ? "index.ts" : "index.tsx")!).toString();
  expect(text).toContain('import { PublicAPI as Implementation } from "@team/components"');
  expect(files.has("locales/messages.ts")).toBe(false);
  expect(text).not.toContain("useLocaleCode");
  if (template !== "service") {
    expect(text).toContain("<Implementation />");
    const localized = businessPluginFiles({
      pluginId: "my-plugin", template, npm: "@team/components", member: "PublicAPI", withLocales: true,
    });
    const localizedText = Buffer.from(localized.get("index.tsx")!).toString();
    expect(localized.has("locales/messages.ts")).toBe(false);
    expect(localizedText).toContain("useLocaleCode");
    expect(localizedText).toContain("<Implementation locale={locale} />");
  }
});
