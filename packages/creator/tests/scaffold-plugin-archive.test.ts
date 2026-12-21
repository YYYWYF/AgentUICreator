import { strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { packBusinessPlugin, readBusinessPluginArchive } from "../src/scaffold/plugin-archive.js";

it("round-trips one frontend delivery with portable paths and the declared slot", () => {
  const id = "expert-picker";
  const placement = { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } as const;
  const files = new Map([
    ["locales/messages.ts", strToU8('export const label = "选择专家";')],
    ["icon.png", new Uint8Array([137, 80, 78, 71])],
  ]);
  const zip = packBusinessPlugin("demo.expert-picker", {
    name: "智能体专家", version: "1.0.0", files,
    manifest: {
      schemaVersion: 1, plugins: [{ id, path: "plugins/expert-picker", required: true }],
      composition: "composition.json", dependencies: "dependencies.json",
    },
    composition: { schemaVersion: 1, instances: [{ key: "picker", pluginId: id, placement }] },
    dependencies: { dependencies: [] },
  });
  expect(Object.keys(unzipSync(zip)).sort()).toEqual([
    "frontend/composition.json", "frontend/dependencies.json", "frontend/manifest.json",
    "frontend/plugins/expert-picker/icon.png", "frontend/plugins/expert-picker/locales/messages.ts", "plugin.json",
  ]);
  const { metadata, source } = readBusinessPluginArchive(zip);
  expect(metadata).toEqual({
    schemaVersion: 1, id: "demo.expert-picker", name: "智能体专家", version: "1.0.0",
    publisher: { id: "demo", name: "demo" }, frontend: { manifest: "frontend/manifest.json" },
  });
  expect(source).toEqual({ pluginId: id, placement, files });

  const entries = unzipSync(zip);
  const rewrite = (patch: Record<string, unknown>) => zipSync({
    ...entries, "plugin.json": strToU8(JSON.stringify({ ...metadata, ...patch })),
  });
  expect(() => readBusinessPluginArchive(rewrite({ backend: { archive: "backend/agent.zip" } })))
    .toThrow("BUSINESS_PLUGIN_BACKEND_UNSUPPORTED");
  expect(readBusinessPluginArchive(rewrite({ note: "extra" })).source).toEqual(source);
  for (const invalid of ["-.-", "team.-bad", "team-.demo", "demo.test-"]) {
    expect(() => readBusinessPluginArchive(rewrite({ id: invalid }))).toThrow();
  }
  expect(readBusinessPluginArchive(rewrite({ id: "a.b" })).metadata.id).toBe("a.b");
});
