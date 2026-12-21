import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { listBusinessPlugins, planBusinessBundleInstall, verifyUIProject } from "@za38.03/agent-ui-creator/project/dev";
import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { readBusinessPluginArchive } from "../src/scaffold/plugin-archive.js";

const bin = fileURLToPath(new URL("../dist/za38-cli.js", import.meta.url));
const execute = promisify(execFile);
const ui = "src/agent-ui";
const layout = ui + "/app-ui.json";
const registry = ui + "/plugins/registry.generated.ts";

async function host(root: string, example = "creator-assistant-host") {
  const source = fileURLToPath(new URL("../../../examples/" + example + "/", import.meta.url));
  for (const name of ["src", ".agent-ui", "package.json", "tsconfig.json", "index.html", "vite.config.ts"]) {
    await cp(path.join(source, name), path.join(root, name), { recursive: true });
  }
  await symlink(path.join(source, "node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
}

async function put(root: string, file: string, body: string) {
  const dest = path.join(root, ui, file);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, body);
}

async function authorPackage(root: string) {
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
  const zip = path.join(root, "group.zip");
  await runPluginCLI(["pack", plugins.join(","), "--optional", "panel,detail,spare", "--id", "demo.group", "--out", zip], { root });
  return zip;
}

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
        const model = JSON.parse(await readFile(path.join(root, layout), "utf8"));
        const row = model.root.children[1];
        row.children[0].minWidth = 480;
        model.root.children[1] = { type: "panel", minWidth: 960, child: row };
        await writeFile(path.join(root, layout), JSON.stringify(model));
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
