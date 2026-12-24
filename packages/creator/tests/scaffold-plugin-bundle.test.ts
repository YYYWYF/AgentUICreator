import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { exportBusinessPlugins, listBusinessPlugins, planBusinessBundleInstall, verifyUIProject } from "@za38.03/agent-ui-creator/project/dev";
import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { wrapAskPrompter, type ScaffoldPrompter, type SelectPromptRequest } from "../src/scaffold/prompts.js";
import { enUS } from "../src/ui/i18n/en-US.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { assembleFrontend, readBusinessPluginArchive } from "../src/scaffold/plugin-archive.js";

const bin = fileURLToPath(new URL("../dist/za38-cli.js", import.meta.url));
const execute = promisify(execFile);
const ui = "src/agent-ui";
const layout = ui + "/app-ui.json";
const registry = ui + "/plugins/registry.generated.ts";

async function host(root: string, example = "creator-assistant-host", modulesRoot = root) {
  const source = fileURLToPath(new URL("../../../examples/" + example + "/", import.meta.url));
  for (const name of ["src", ".agent-ui", "package.json", "tsconfig.json", "index.html", "vite.config.ts"]) {
    await cp(path.join(source, name), path.join(root, name), { recursive: true });
  }
  await symlink(path.join(source, "node_modules"), path.join(modulesRoot, "node_modules"), process.platform === "win32" ? "junction" : "dir");
}

async function put(root: string, file: string, body: string) {
  const dest = path.join(root, ui, file);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, body);
}

async function authorPlugins(root: string) {
  await host(root);
  const plugins = ["entry", "detail", "panel", "card", "provider", "spare"];
  const specs = {
    entry: { capabilities: ["conversation-composer-leading-action"], authoring: {
      intents: ["entry"], defaultPlacement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" },
    } },
    panel: { capabilities: ["business-content"], slots: { children: { content: {
      description: "Content", cardinality: "one", optional: false, accepts: { anyOfCapabilities: ["business-content"] },
    } } }, authoring: { intents: ["panel"], recommendedSize: { width: "320px" },
      defaultPlacement: { type: "relative", anchorPluginId: "conversation-surface", relation: "after" } } },
    detail: { capabilities: ["business-content"], authoring: {
      intents: ["detail"], defaultPlacement: { type: "plugin_slot", parentPluginId: "panel", slot: "content" },
    } },
    spare: { capabilities: ["business-content"], authoring: {
      intents: ["spare"], defaultPlacement: { type: "plugin_slot", parentPluginId: "panel", slot: "content" },
    } },
    card: { data: { messageUI: true }, capabilities: ["business-content"] },
    provider: { capabilities: ["headless"] },
  };
  await put(root, "shared/avatar.ts", 'import "../locales/labels.json"; import "./style.css";');
  await put(root, "shared/style.css", '.icon { background: url("../assets/icon.svg"); }');
  await put(root, "assets/icon.svg", "<svg/>");
  await put(root, "locales/labels.json", "{}");
  await put(root, "services/selection.ts", 'export const selection = "business.selection";');
  for (const [id, spec] of Object.entries(specs)) {
    await put(root, "plugins/" + id + "/manifest.json", JSON.stringify({ id, name: id, description: id, version: "1.0.0", ...spec }));
    const extra = id === "provider" ? 'provides: [selection], setup({ services }) { return services.provide(selection, {}); },'
      : id === "entry" ? "inject: [selection]," : id === "card" ? 'dataMessageUIs: [defineDataMessageUI<unknown>({ name: "card", render: () => null })],' : "";
    const imports = [
      id === "entry" || id === "provider" ? 'import { selection } from "../../services/selection";' : "",
      id === "entry" || id === "panel" ? 'import "../../shared/avatar.js";' : "",
      id === "card" ? 'import { defineDataMessageUI } from "@za38.03/agent-ui-plugins";' : "",
    ];
    await put(root, "plugins/" + id + "/definition.ts", [
      ...imports, 'import manifest from "./manifest.json";',
      'import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
      "const definition: UIPluginDefinition = { manifest: parseUIPluginManifest(manifest), " + extra + " Component: " + (id === "panel" ? '({ renderSlot }) => renderSlot("content")' : "() => null") + " };",
      "export default definition;",
    ].join("\n"));
  }
  return plugins;
}

async function makePanelSpace(root: string) {
  const model: { root: { children: unknown[] } } = JSON.parse(await readFile(path.join(root, layout), "utf8"));
  const row = model.root.children[1] as { children: [{ minWidth?: number }] };
  row.children[0].minWidth = 480;
  model.root.children[1] = { type: "panel", minWidth: 960, child: row };
  await writeFile(path.join(root, layout), JSON.stringify(model));
}

async function authorPackage(root: string) {
  const plugins = await authorPlugins(root);
  const zip = path.join(root, "group.zip");
  await runPluginCLI(["pack", plugins.join(","), "--optional", "panel,detail,spare", "--id", "demo.group", "--out", zip], { root });
  return zip;
}

it("selects compatible target slots and retains installed options across interactive installs", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "za38 安装向导 "));
  try {
    const zip = await authorPackage(path.join(temp, "author"));
    const root = path.join(temp, "target");
    await host(root);
    const original = await readFile(path.join(root, layout));
    const direct = (...flags: string[]) => runPluginCLI(["install", zip, "--locale", "en-US", ...flags], { root, confirm: async () => true });
    await expect(direct("--select", "entry")).rejects.toThrow(/--select.*detail.*panel.*spare/u);
    await expect(direct("--restore", "missing")).rejects.toThrow(/--restore.*entry/u);
    await expect(direct("--placement", "missing=none")).rejects.toThrow(/--placement.*DEFINITION_INVALID/u);
    await expect(direct("--placement", "entry=auto")).rejects.toThrow(/--placement.*composer[.]leadingActions/u);
    const messages = enUS.scaffold;
    const options: string[][] = [];
    const defaults: string[][] = [];
    const prompts: string[][] = [];
    const info: string[] = [];
    const answers = ["adjust", "composer.trailingActions", "none", "keep"];
    const prompter: ScaffoldPrompter = {
      ...wrapAskPrompter(async () => { throw new Error("Unexpected free-form input"); }),
      isInteractive: true,
      info: value => info.push(value),
      note: value => info.push(value),
      async multiselect(request) {
        options.push(request.options.map(item => item.value));
        defaults.push([...(request.initialValues ?? [])]);
        return request.options.filter(item => item.value !== "spare").map(item => item.value);
      },
      async select<T extends string>(request: SelectPromptRequest<T>) {
        prompts.push(request.options.map(item => item.value));
        const answer = answers.shift();
        const choice = request.options.find(item => item.value === answer);
        if (!choice) throw new Error("Missing " + answer + " in " + prompts.at(-1)?.join(","));
        return choice.value;
      },
      async confirm(request) { return request.message === messages.pluginOnly; },
    };
    const run = () => runPluginCLI(["install", zip, "--locale", "en-US"], { root, prompter });
    await run();
    expect(prompts[1]).toEqual(expect.arrayContaining(["keep", "none", "composer.leadingActions", "composer.trailingActions"]));
    expect(prompts[1]).not.toContain("composer.submitAction");
    expect(prompts[2]).not.toContain("composer.leadingActions");
    expect(prompts).toHaveLength(4);
    expect(info.join("\n")).toContain("trailingActions");
    expect(await readFile(path.join(root, layout))).toEqual(original);
    expect(existsSync(path.join(root, ui, "plugins/entry"))).toBe(false);

    const install = (select: string) => runPluginCLI(["install", zip, "--select", select], { root, confirm: async () => true });
    await install("detail");
    info.length = 0;
    prompts.length = 0;
    answers.push("adjust", "keep");
    await run();
    expect(options).toEqual([["detail", "panel", "spare"], ["panel", "spare"]]);
    expect(info.some(line => line.includes("detail") && line.includes("retained"))).toBe(true);
    expect(defaults).toEqual([["detail", "panel", "spare"], []]);
    expect(info.some(line => line.includes("No compatible slots") && line.includes("detail"))).toBe(true);
    expect(prompts).toEqual([["keep", "adjust"], ["keep", "none"]]);
    await install("all");
    await runPluginCLI(["install", zip, "--locale", "en-US", "--install-only"], { root, prompter });
    expect(options).toHaveLength(2);

    const unplaced = path.join(temp, "unplaced");
    await host(unplaced);
    await runPluginCLI(["install", zip, "--select", "none", "--placement", "entry=none"], { root: unplaced, confirm: async () => true });
    prompts.length = 0;
    answers.push("adjust", "composer.trailingActions");
    await runPluginCLI(["install", zip, "--select", "none", "--locale", "en-US"], {
      root: unplaced, prompter: { ...prompter, confirm: async () => true },
    });
    expect(prompts[1]).toContain("composer.trailingActions");
    expect(prompts[1]).not.toContain("none");
    expect(await readFile(path.join(unplaced, layout), "utf8")).toMatch(/"trailingActions"[\s\S]*"pluginId": "entry"/u);

    const noDefaultDir = path.join(temp, "no-default");
    await host(noDefaultDir);
    await runPluginCLI(["create", "frontend", "plain-view", "--template", "view"], { root: noDefaultDir });
    const noDefaultZip = path.join(noDefaultDir, "plain.zip");
    await runPluginCLI(["pack", "plain-view", "--id", "demo.plain", "--placement", "plain-view=none", "--out", noDefaultZip], {
      root: noDefaultDir,
    });
    const noDefaultTarget = path.join(temp, "no-default-target");
    await host(noDefaultTarget);
    prompts.length = 0;
    info.length = 0;
    answers.push("adjust");
    await runPluginCLI(["install", noDefaultZip, "--locale", "en-US"], {
      root: noDefaultTarget, prompter,
    });
    expect(prompts).toEqual([["keep", "adjust"]]);
    expect(info.some(line => line.includes("No compatible slots") && line.includes("plain-view"))).toBe(true);
  } finally { await rm(temp, { recursive: true, force: true }); }
}, 120_000);

it("keeps the suggested required slot available only to its own child during adjustment", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "za38 required slot "));
  try {
    const zip = await authorPackage(path.join(temp, "author"));
    const { plugins, resources } = readBusinessPluginArchive(await readFile(zip));
    const root = path.join(temp, "target");
    await host(root);
    await makePanelSpace(root);
    const plan = await planBusinessBundleInstall(root, "demo.group", plugins.map(item => item.source), resources, []);
    expect(await plan.placementSlots("detail", new Map())).toContain("panel.content");
    expect(await plan.placementSlots("spare", new Map())).not.toContain("panel.content");
    expect(await plan.placementSlots("spare", new Map([["detail", { type: "none" }]]))).toContain("panel.content");
    expect(await plan.placementSlots("panel", new Map())).not.toContain("panel.content");
    expect(await plan.placementSlots("provider", new Map())).toEqual([]);
  } finally { await rm(temp, { recursive: true, force: true }); }
}, 60_000);

it("requires a non-optional child for a required slot and non-optional placement anchors", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 required "));
  try {
    await authorPlugins(root);
    const items = await exportBusinessPlugins(root, ["panel", "detail", "spare", "entry"], "demo.required");
    const assemble = (...optional: string[]) => () => assembleFrontend(items, new Set(optional));
    expect(assemble("spare")).not.toThrow();
    expect.soft(assemble("detail", "spare")).toThrow("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY");
    for (const type of ["sibling", "relative"] as const) {
      items[0]!.composition.instances[0]!.placement = { type, anchorPluginId: "entry", relation: "after" };
      expect.soft(assemble("entry")).toThrow("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY");
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("round trips internal keys, filters resources and activates one candidate composition on all three templates", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "za38 组合 "));
  try {
    const zip = await authorPackage(path.join(temp, "author"));
    const wizard = execute(process.execPath, [bin, "plugin", "pack"], { cwd: path.dirname(zip) });
    wizard.child.stdin?.end(["1", "3,1", "2", "demo.wizard", "", "", "", "none", "y", "y", ""].join("\n"));
    await wizard;
    const saved = JSON.parse(await readFile(path.join(temp, "author/.za38/packaging/demo.wizard.json"), "utf8"));
    expect(saved.frontend.plugins).toEqual([
      { id: "entry", required: true, placement: { type: "none" } }, { id: "card", required: false },
    ]);
    const bytes = await readFile(zip);
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).filter(name => name.endsWith("avatar.ts"))).toEqual(["frontend/shared/avatar.ts"]);
    const data = JSON.parse(Buffer.from(entries["frontend/composition.json"]!).toString());
    expect(data.instances[1].placement).toEqual({ type: "plugin_slot", parentKey: "panel", slot: "content" });
    for (const parentKey of ["missing", "detail"]) {
      data.instances[1].placement.parentKey = parentKey;
      expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/composition.json": strToU8(JSON.stringify(data)) }))).toThrow("INVALID_MANIFEST");
    }
    for (const example of ["creator-assistant-host", "creator-embedded-host", "creator-host-sandbox"]) {
      const root = path.join(temp, example);
      await host(root, example);
      if (example === "creator-assistant-host") {
        await makePanelSpace(root);
      }
      const before = await readFile(path.join(root, layout), "utf8");
      const confirm = async () => true;
      const args = ["install", zip];
      if (example === "creator-embedded-host") {
        await runPluginCLI([...args, "--select", "none", "--install-only"], { root, confirm });
        expect(await readFile(path.join(root, layout), "utf8")).toBe(before);
        expect((await listBusinessPlugins(root)).filter(item => ["entry", "provider", "card"].includes(item.pluginId))
          .map(item => item.status)).toEqual(["unplaced", "unplaced", "unplaced"]);
        expect(existsSync(path.join(root, ui, "plugins/panel"))).toBe(false);
        expect((await verifyUIProject(root)).errors).toEqual([]);
      } else {
        if (example === "creator-host-sandbox") args.push("--placement", "entry=composer.trailingActions");
        const run = execute(process.execPath, [bin, "plugin", ...args], { cwd: root });
        run.child.stdin?.end("y\n");
        const { stdout } = await run;
        const model = await readFile(path.join(root, layout), "utf8");
        for (const id of ["entry", "card", "provider", "add-attachment-action"]) {
          expect(model, stdout).toContain('"pluginId": "' + id + '"');
        }
        if (example === "creator-assistant-host") {
          expect(model, stdout).toContain("320px");
          expect(model).not.toContain('"pluginId": "spare"');
          expect(stdout).toContain("slot-cardinality-full");
          expect((await verifyUIProject(root)).errors).toEqual([]);
          await execute(process.execPath, ["node_modules/typescript/lib/tsc.js", "--noEmit"], { cwd: root });
          await execute(process.execPath, ["node_modules/vite/bin/vite.js", "build"], { cwd: root });
          expect(model, stdout).toMatch(/"pluginId": "panel"[\s\S]*"content"[\s\S]*"pluginId": "detail"/u);
        } else {
          expect(stdout).toContain("暂不启用");
          expect(model).toMatch(/"trailingActions"[\s\S]*"pluginId": "entry"/u);
          expect(model).not.toContain('"pluginId": "detail"');
        }
      }
      expect(await readFile(path.join(root, ui, "plugins/entry/definition.ts"), "utf8")).toContain("../../shared/business/demo.group/avatar.js");
      expect(await readFile(path.join(root, ui, "shared/business/demo.group/style.css"), "utf8")).toContain("./assets/icon.svg");
      expect(existsSync(path.join(root, ui, "services/business/demo.group/selection.ts"))).toBe(true);
      expect(existsSync(path.join(root, ui, "shared/business/demo.group/locales/labels.json"))).toBe(true);
      expect(await readFile(path.join(root, registry), "utf8")).toMatch(/optionalInject: \[[^\]]*agent-ui.locale/u);
    }
    const root = path.join(temp, "partial");
    await host(root);
    const { plugins, resources } = readBusinessPluginArchive(bytes);
    const sources = plugins.filter(item => item.id !== "provider").map(item => item.source);
    const preview = await planBusinessBundleInstall(root, "demo.group", sources, resources, []);
    expect(preview.items.find(item => item.pluginId === "panel")?.reason).toBe("BUSINESS_PLUGIN_SPACE_UNKNOWN");
    expect(preview.items.find(item => item.pluginId === "entry")?.reason).toContain("required-service-missing");
    expect(preview.items.find(item => item.pluginId === "card")?.reason).toBeUndefined();
    await writeFile(path.join(root, layout), (await readFile(path.join(root, layout), "utf8")) + " ");
    await expect(preview.apply()).rejects.toThrow("LAYOUT_CHANGED");
    expect(existsSync(path.join(root, ui, "plugins/entry"))).toBe(false);
  } finally { await rm(temp, { recursive: true, force: true }); }
}, 180_000);

it("supplements selections per target and reuses only compatible, self-contained implementations", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 多目标 "));
  try {
    const author = path.join(root, "author");
    const zip = await authorPackage(author);
    const customer = path.join(root, "apps/customer");
    const advisor = path.join(root, "apps/advisor");
    await Promise.all([host(customer), host(advisor)]);
    const ctx = { root, confirm: async () => true };
    const install = (file: string, ...args: string[]) => runPluginCLI(["install", file, "--frontend-project", "apps/customer", ...args], ctx);
    const record = async (id: string) => JSON.parse(await readFile(path.join(root, ".za38/plugins", id + ".json"), "utf8"));
    await install(zip, "--select", "none");
    await runPluginCLI(["install", zip, "--frontend-project", "apps/advisor", "--select", "detail,panel"], ctx);
    const first = (await record("demo.group")).frontend;
    expect(first["apps/customer"].plugins).toHaveLength(3);
    expect(first["apps/advisor"].plugins).toHaveLength(5);
    await install(zip);
    expect((await record("demo.group")).frontend).toEqual(first);
    await install(zip, "--select", "panel");
    const second = (await record("demo.group")).frontend;
    expect(second["apps/customer"].plugins).toHaveLength(4);
    expect(second["apps/advisor"]).toEqual(first["apps/advisor"]);
    expect(existsSync(path.join(customer, ui, "plugins/detail"))).toBe(false);
    expect(existsSync(path.join(customer, ui, "plugins/panel"))).toBe(true);
    const other = path.join(author, "other.zip");
    await runPluginCLI(["pack", "card,entry", "--id", "second.team", "--optional", "entry", "--out", other], { root: author });
    const before = await readFile(path.join(customer, layout), "utf8");
    await expect(install(other)).rejects.toThrow("PRIVATE_RESOURCE");
    await runPluginCLI(["install", other, "--select", "none", "--frontend-project", "apps/customer"], { root, confirm: async () => false });
    expect(existsSync(path.join(root, ".za38/plugins/second.team.json"))).toBe(false);
    await install(other, "--select", "none");
    expect((await record("second.team")).frontend["apps/customer"].plugins).toMatchObject([
      { pluginId: "card", sharedFrom: "demo.group", layoutStatus: "placed" },
    ]);
    expect(await readFile(path.join(customer, layout), "utf8")).toBe(before);
    await put(customer, "plugins/card/definition.ts", "// local change");
    await expect(install(other)).rejects.toThrow("CONFLICT");
    expect(await readFile(path.join(customer, ui, "plugins/card/definition.ts"), "utf8")).toBe("// local change");
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it("resolves host runtime and custom service constants, validates optional dependencies, trims CLI lists and rejects application placements", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "za38 p4fix "));
  try {
    const author = path.join(temp, "author");
    const target = path.join(temp, "target");
    await Promise.all([host(author), host(target)]);
    await put(author, "shared/helper.ts", 'export const helper = "ok";\n');
    await put(author, "locales/zh-CN.json", JSON.stringify({ title: "标题", detail: "详情 {name}" }));
    await put(author, "locales/en-US.json", JSON.stringify({ title: "Title" }));
    await put(author, "locales/index.ts", 'import zh from "./zh-CN.json";\nimport en from "./en-US.json";\nexport { zh, en };\n');
    await put(author, "services/bundle-only.ts", 'export const BUNDLE_ONLY = "business.only";\n');

    await put(author, "plugins/host-consumer/manifest.json", JSON.stringify({
      id: "host-consumer", name: "Host Consumer", description: "Uses host runtime service", version: "1.0.0",
      capabilities: ["conversation-composer-leading-action"],
      authoring: { intents: ["consume"], defaultPlacement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } },
    }));
    await put(author, "plugins/host-consumer/definition.ts", [
      'import { AGENT_UI_THEME_SERVICE } from "@za38.03/agent-ui-runtime/ui/services/agent-ui-theme";',
      'import "../../shared/helper";',
      'import "../../locales";',
      'import manifest from "./manifest.json";',
      'import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
      "const definition: UIPluginDefinition = { manifest: parseUIPluginManifest(manifest), inject: [AGENT_UI_THEME_SERVICE], Component: () => null };",
      "export default definition;",
    ].join("\n"));

    await put(author, "plugins/custom-consumer/manifest.json", JSON.stringify({
      id: "custom-consumer", name: "Custom Consumer", description: "Uses bundle service", version: "1.0.0",
      capabilities: ["conversation-composer-trailing-action"],
      authoring: { intents: ["consume"], defaultPlacement: { type: "plugin_slot", parentPluginId: "composer", slot: "trailingActions" } },
    }));
    await put(author, "plugins/custom-consumer/definition.ts", [
      'import { BUNDLE_ONLY } from "../../services/bundle-only";',
      'import manifest from "./manifest.json";',
      'import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
      "const definition: UIPluginDefinition = { manifest: parseUIPluginManifest(manifest), inject: [BUNDLE_ONLY], Component: () => null };",
      "export default definition;",
    ].join("\n"));

    await put(author, "plugins/bundle-provider/manifest.json", JSON.stringify({
      id: "bundle-provider", name: "Bundle Provider", description: "Provides bundle service", version: "1.0.0",
      capabilities: ["headless"],
    }));
    await put(author, "plugins/bundle-provider/definition.ts", [
      'import { BUNDLE_ONLY } from "../../services/bundle-only";',
      'import manifest from "./manifest.json";',
      'import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
      "const definition: UIPluginDefinition = { manifest: parseUIPluginManifest(manifest), provides: [BUNDLE_ONLY], setup({ services }) { return services.provide(BUNDLE_ONLY, {}); }, Component: () => null };",
      "export default definition;",
    ].join("\n"));

    // Reject packing all plugins as optional or making a required service provider optional.
    await expect(runPluginCLI([
      "pack", "host-consumer", "--optional", "host-consumer", "--id", "demo.allopt", "--out", path.join(temp, "allopt.zip"),
    ], { root: author })).rejects.toThrow("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY");
    await expect(runPluginCLI([
      "pack", "custom-consumer, bundle-provider", "--optional", "bundle-provider", "--id", "demo.optdep", "--out", path.join(temp, "optdep.zip"),
    ], { root: author })).rejects.toThrow("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY");

    // Pack with whitespace around comma-separated IDs and inspect shared-resource disclosure + shared locale metadata.
    const zip = path.join(temp, "host-services.zip");
    const packed = await execute(process.execPath, [
      bin, "plugin", "pack", "host-consumer, custom-consumer, bundle-provider", "--optional", "custom-consumer", "--id", "demo.services", "--out", zip,
    ], { cwd: author });
    expect(packed.stdout).toContain("共享资源");
    expect(packed.stdout).toContain("不能直接复用");
    const archive = readBusinessPluginArchive(await readFile(zip));
    expect(archive.plugins.find(p => p.id === "host-consumer")?.localization).toEqual({
      defaultLocale: "zh-CN", supportedLocales: ["zh-CN", "en-US"],
    });

    // A workspace app may have its own node_modules while Runtime is hoisted.
    const workspace = path.join(temp, "工作区");
    const app = path.join(workspace, "apps", "chat");
    await host(app, "creator-assistant-host", workspace);
    await mkdir(path.join(app, "node_modules"));
    const consumer = archive.plugins.find(p => p.id === "host-consumer")!;
    const plan = await planBusinessBundleInstall(app, archive.metadata.id, [consumer.source], archive.resources, []);
    expect(plan.items[0]?.inject).toEqual(["agent-ui.theme"]);
    expect(plan.items[0]?.reason).toBeUndefined();

    // Reject overriding placement on an application-only plugin.
    await expect(runPluginCLI([
      "install", zip, "--placement", "bundle-provider=composer.leadingActions",
    ], { root: target, confirm: async () => true })).rejects.toThrow("BUSINESS_PLUGIN_SLOT_SOURCE_REQUIRED");

    // Install with whitespace in --select and --placement, verifying host Runtime services resolve cleanly.
    const run = execute(process.execPath, [
      bin, "plugin", "install", zip, "--select", " custom-consumer ", "--placement", " host-consumer = composer.trailingActions ",
    ], { cwd: target });
    run.child.stdin?.end("y\n");
    const { stdout } = await run;
    expect(stdout).toContain("提供服务");
    expect(stdout).toContain("依赖服务");
    const model = await readFile(path.join(target, layout), "utf8");
    expect(model).toContain('"pluginId": "host-consumer"');
    expect(model).toContain('"pluginId": "custom-consumer"');
    expect(model).toContain('"pluginId": "bundle-provider"');

    // Verify incomingFacts resolves a host-owned services/ constant directly.
    await put(target, "services/host-note.ts", 'export const HOST_NOTE = "host.note";\n');
    const hostServicePlan = await planBusinessBundleInstall(target, "demo.hostsvc", [{
      pluginId: "host-note-provider",
      placement: { type: "application" },
      files: new Map<string, Uint8Array>([
        ["manifest.json", strToU8(JSON.stringify({ id: "host-note-provider", name: "Host Note", description: "Uses host service file", version: "1.0.0", capabilities: ["headless"] }))],
        ["definition.ts", strToU8([
          'import { HOST_NOTE } from "../../services/host-note";',
          'import manifest from "./manifest.json";',
          'import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
          "const definition: UIPluginDefinition = { manifest: parseUIPluginManifest(manifest), provides: [HOST_NOTE], setup({ services }) { return services.provide(HOST_NOTE, {}); }, Component: () => null };",
          "export default definition;",
        ].join("\n"))],
      ]),
    }], new Map(), []);
    expect(hostServicePlan.items[0]?.provides).toEqual(["host.note"]);
    expect(hostServicePlan.items[0]?.reason).toBeUndefined();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 120_000);
