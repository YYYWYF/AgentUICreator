import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import type { BusinessPluginSource, exportBusinessPlugin } from "@za38.03/agent-ui-creator/project/dev";

const businessId = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const packageManifest = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(businessId),
  name: z.string().min(1),
  version: z.string().min(1),
  publisher: z.object({ id: z.string(), name: z.string() }),
  frontend: z.object({ manifest: z.literal("frontend/manifest.json") }),
});
const frontendManifest = z.object({
  schemaVersion: z.literal(1),
  plugins: z.tuple([z.object({ id: z.string(), path: z.string(), required: z.literal(true) })]),
  composition: z.literal("composition.json"),
  dependencies: z.literal("dependencies.json"),
});
const composition = z.object({
  schemaVersion: z.literal(1),
  instances: z.tuple([z.object({
    key: z.string(), pluginId: z.string(),
    placement: z.object({ type: z.literal("plugin_slot"), parentPluginId: z.string(), slot: z.string() }),
  })]),
});

const encode = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + "\n");

/** Bundle a single frontend delivery. Archive paths always use forward slashes. */
export function packBusinessPlugin(id: string, plugin: Awaited<ReturnType<typeof exportBusinessPlugin>>) {
  if (!businessId.test(id)) throw new Error("BUSINESS_PLUGIN_INVALID_ID");
  const publisher = id.split(".")[0];
  const metadata = packageManifest.parse({
    schemaVersion: 1, id, name: plugin.name, version: plugin.version,
    publisher: { id: publisher, name: publisher }, frontend: { manifest: "frontend/manifest.json" },
  });
  const entries: Record<string, Uint8Array> = {
    "plugin.json": encode(metadata),
    "frontend/manifest.json": encode(plugin.manifest),
    "frontend/composition.json": encode(plugin.composition),
    "frontend/dependencies.json": encode(plugin.dependencies),
  };
  const prefix = `frontend/${plugin.manifest.plugins[0].path}/`;
  for (const [file, bytes] of plugin.files) entries[prefix + file] = bytes;
  return zipSync(entries);
}

/** Read only the declared plugin subtree. Operator resolves its files in the target project. */
export function readBusinessPluginArchive(bytes: Uint8Array) {
  const entries = unzipSync(bytes);
  function readJson(file: string): unknown {
    const entry = entries[file];
    if (!entry) throw new Error(`BUSINESS_PLUGIN_MISSING_FILE ${file}`);
    return JSON.parse(strFromU8(entry)) as unknown;
  }
  const declared = readJson("plugin.json");
  // Check module declarations before Zod strips unknown metadata.
  if (declared && typeof declared === "object" && Object.hasOwn(declared, "backend")) {
    throw new Error("BUSINESS_PLUGIN_BACKEND_UNSUPPORTED");
  }
  const metadata = packageManifest.parse(declared);
  const manifest = frontendManifest.parse(readJson(metadata.frontend.manifest));
  const [plugin] = manifest.plugins;
  const [instance] = composition.parse(readJson("frontend/" + manifest.composition)).instances;
  z.object({ dependencies: z.tuple([]) }).parse(readJson("frontend/" + manifest.dependencies));
  if (plugin.id !== instance.pluginId || plugin.path !== `plugins/${plugin.id}`) {
    throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
  }
  const prefix = `frontend/${plugin.path}/`;
  const files = new Map<string, Uint8Array>();
  for (const [file, content] of Object.entries(entries)) {
    if (file.startsWith(prefix) && !file.endsWith("/")) files.set(file.slice(prefix.length), content);
  }
  const source: BusinessPluginSource = { pluginId: plugin.id, placement: instance.placement, files };
  return { metadata, source };
}
