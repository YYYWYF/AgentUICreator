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
    .toThrow("BUSINESS_PLUGIN_MISSING_BACKEND");
  const backend = { name: "agent.zip", bytes: zipSync({ "note.txt": strToU8("fixture") }) };
  const combined = readBusinessPluginArchive(zipSync({
    ...unzipSync(rewrite({ backend: { archive: "backend/agent.zip" } })), "backend/agent.zip": backend.bytes,
  }));
  expect(combined.source).toEqual(source);
  expect(combined.backend).toEqual(backend);
  expect(() => readBusinessPluginArchive(rewrite({ schemaVersion: 2 }))).toThrow("UNSUPPORTED_VERSION");
  expect(() => readBusinessPluginArchive(rewrite({ other: { manifest: "other.json" } }))).toThrow("UNSUPPORTED_MODULE");
  expect(readBusinessPluginArchive(rewrite({ note: "extra" })).source).toEqual(source);
  for (const invalid of ["-.-", "team.-bad", "team-.demo", "demo.test-"]) {
    expect(() => readBusinessPluginArchive(rewrite({ id: invalid }))).toThrow();
  }
  expect(readBusinessPluginArchive(rewrite({ id: "a.b" })).metadata.id).toBe("a.b");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/manifest.json": strToU8(JSON.stringify({ schemaVersion: 2 })) })))
    .toThrow("BUSINESS_PLUGIN_UNSUPPORTED_VERSION");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/manifest.json": strToU8(JSON.stringify({ schemaVersion: 1, plugins: [] })) })))
    .toThrow("BUSINESS_PLUGIN_INVALID_MANIFEST");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/composition.json": strToU8(JSON.stringify({ schemaVersion: 1, instances: [] })) })))
    .toThrow("BUSINESS_PLUGIN_INVALID_MANIFEST");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/dependencies.json": strToU8(JSON.stringify({ dependencies: [{ name: "" }] })) })))
    .toThrow("BUSINESS_PLUGIN_INVALID_MANIFEST");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "frontend/plugins/extra/index.ts": strToU8("export {};") })))
    .toThrow("BUSINESS_PLUGIN_UNSUPPORTED_MODULE");
});

it("keeps the backend ZIP intact and requires a unique portable module path", () => {
  const info = { name: "基金查询", version: "1.0.0" };
  const backend = { name: "基金 查询.zip", bytes: zipSync({ "nested/agent": new Uint8Array([0, 255]) }) };
  const zip = packBusinessPlugin("demo.fund", info, backend);
  const entries = unzipSync(zip);
  expect(Object.keys(entries).sort()).toEqual(["backend/基金 查询.zip", "plugin.json"]);
  const result = readBusinessPluginArchive(zip);
  expect(result.source).toBeUndefined();
  expect(result.backend).toEqual(backend);
  expect(result.metadata.backend?.archive).toBe("backend/基金 查询.zip");
  expect(() => readBusinessPluginArchive(backend.bytes)).toThrow("PACKAGE_REQUIRED");
  expect(() => readBusinessPluginArchive(zipSync({ ...entries, "backend/extra.zip": backend.bytes }))).toThrow("UNSUPPORTED_MODULE");
  expect(() => packBusinessPlugin("demo.fund", info, { ...backend, bytes: strToU8("no zip") })).toThrow("INVALID_BACKEND");
  for (const archive of ["backend/../x.zip", "backend/a/b.zip", "backend/a\\b.zip", "C:/a.zip", "backend/file.txt"]) {
    const manifest = { ...result.metadata, backend: { archive } };
    expect(() => readBusinessPluginArchive(zipSync({ "plugin.json": strToU8(JSON.stringify(manifest)) }))).toThrow("INVALID_MANIFEST");
  }
  expect(() => readBusinessPluginArchive(zipSync({
    "plugin.json": strToU8(JSON.stringify({ ...result.metadata, backend: undefined })),
  }))).toThrow("INVALID_MANIFEST");
});

it("rejects unsafe, duplicate and oversized outer entries before extraction", () => {
  const packed = packBusinessPlugin("team.demo", { name: "Demo", version: "1" }, {
    name: "agent.zip", bytes: zipSync({ "agent.txt": strToU8("opaque") }),
  });
  for (const name of ["../escape", "C:\\escape", "aux.txt", ".env.local", "key.pem", "PLUGIN.JSON", "constructor", "bad\u007fname.txt"]) {
    expect(() => readBusinessPluginArchive(zipSync({ ...unzipSync(packed), [name]: strToU8("x") }))).toThrow("INVALID_ZIP");
  }
  const duplicate = Buffer.from(zipSync({ ...unzipSync(packed), "second.json": strToU8("x") }));
  duplicate.write("plugin.json", duplicate.lastIndexOf("second.json"));
  expect(() => readBusinessPluginArchive(duplicate)).toThrow("INVALID_ZIP");
  const inflated = Buffer.from(packed);
  inflated.writeUInt32LE(0x70000000, inflated.lastIndexOf("PK\x01\x02") + 24);
  expect(() => readBusinessPluginArchive(inflated)).toThrow("INVALID_ZIP");
});
