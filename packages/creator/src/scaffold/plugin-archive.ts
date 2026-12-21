import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { z } from "zod";
import type { BusinessPluginSource, exportBusinessPlugin } from "@za38.03/agent-ui-creator/project/dev";

const businessId = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const backendPath = /^backend\/[^<>:"/\\|?*\u0000-\u001f]+\.[zZ][iI][pP]$/u;
const packageManifest = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(businessId),
  name: z.string().min(1),
  version: z.string().min(1),
  publisher: z.object({ id: z.string(), name: z.string() }),
  frontend: z.object({ manifest: z.literal("frontend/manifest.json") }).optional(),
  backend: z.object({ archive: z.string().regex(backendPath) }).optional(),
}).refine(value => value.frontend || value.backend);
const locale = z.enum(["zh-CN", "en-US"]);
const localization = z.object({ defaultLocale: locale, supportedLocales: z.array(locale).min(1) })
  .refine(value => value.supportedLocales.includes(value.defaultLocale));
const frontendManifest = z.object({
  schemaVersion: z.literal(1),
  plugins: z.tuple([z.object({ id: z.string(), path: z.string(), required: z.literal(true), localization: localization.optional() })]),
  composition: z.literal("composition.json"),
  dependencies: z.literal("dependencies.json"),
});
export const placementSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("plugin_slot"), parentPluginId: z.string().min(1), slot: z.string().min(1) }),
  z.object({ type: z.literal("relative"), anchorPluginId: z.string().min(1), relation: z.enum(["before", "after", "above", "below"]) }),
  z.object({ type: z.literal("sibling"), anchorPluginId: z.string().min(1), relation: z.enum(["before", "after"]) }),
  z.object({ type: z.literal("application") }),
  z.object({ type: z.literal("none") }),
]);
const composition = z.object({
  schemaVersion: z.literal(1),
  instances: z.tuple([z.object({
    key: z.string(), pluginId: z.string(),
    placement: placementSchema,
  })]),
});

type FrontendPlugin = Pick<Awaited<ReturnType<typeof exportBusinessPlugin>>, "name" | "version" | "manifest" | "composition" | "dependencies"> & Pick<BusinessPluginSource, "files">;
export interface BackendArchive { name: string; bytes: Uint8Array }

const encode = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + "\n");

function checkBackendZip(bytes: Uint8Array) {
  // Read the ZIP directory only. Backend payloads are never inflated or interpreted here.
  try { unzipSync(bytes, { filter: () => false }); }
  catch { throw new Error("BUSINESS_PLUGIN_INVALID_BACKEND"); }
}

/** Reject invalid package identities before invoking the backend exporter. */
export function validateBusinessId(id: string) {
  if (!businessId.test(id)) throw new Error("BUSINESS_PLUGIN_INVALID_ID");
}

/** Bundle one or both modules. Archive paths always use forward slashes. */
export function packBusinessPlugin(
  id: string, plugin: FrontendPlugin | Pick<FrontendPlugin, "name" | "version">, backend?: BackendArchive, publisherName?: string,
) {
  validateBusinessId(id);
  const publisher = id.split(".")[0];
  const entries: Zippable = {};
  if (backend && !backendPath.test(`backend/${backend.name}`)) throw new Error("BUSINESS_PLUGIN_INVALID_BACKEND");
  const metadata = packageManifest.parse({
    schemaVersion: 1, id, name: plugin.name, version: plugin.version,
    publisher: { id: publisher, name: publisherName ?? publisher },
    ...("manifest" in plugin && { frontend: { manifest: "frontend/manifest.json" } }),
    ...(backend && { backend: { archive: `backend/${backend.name}` } }),
  });
  entries["plugin.json"] = encode(metadata);
  if ("manifest" in plugin) {
    entries["frontend/manifest.json"] = encode(plugin.manifest);
    entries["frontend/composition.json"] = encode(plugin.composition);
    entries["frontend/dependencies.json"] = encode(plugin.dependencies);
    const prefix = `frontend/${plugin.manifest.plugins[0].path}/`;
    for (const [file, bytes] of plugin.files) entries[prefix + file] = bytes;
  }
  if (backend && metadata.backend) {
    checkBackendZip(backend.bytes);
    // Store an already compressed ZIP without recompressing it.
    entries[metadata.backend.archive] = [backend.bytes, { level: 0 }];
  }
  return zipSync(entries);
}

/** Allow ordinary extra metadata, but never silently skip a new module or format. */
function parsePackage(value: unknown) {
  if (value && typeof value === "object") {
    if ("schemaVersion" in value && value.schemaVersion !== 1) throw new Error("BUSINESS_PLUGIN_UNSUPPORTED_VERSION");
    for (const [key, field] of Object.entries(value)) {
      if (key !== "frontend" && key !== "backend" && field && typeof field === "object"
        && ("manifest" in field || "archive" in field)) throw new Error("BUSINESS_PLUGIN_UNSUPPORTED_MODULE");
    }
  }
  const result = packageManifest.safeParse(value);
  if (!result.success) throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
  return result.data;
}

/** Only the declared frontend subtree and the original backend ZIP are handed off. */
export function readBusinessPluginArchive(bytes: Uint8Array) {
  let entries: ReturnType<typeof unzipSync>;
  try { entries = unzipSync(bytes); }
  catch (cause) { throw new Error("BUSINESS_PLUGIN_INVALID_ZIP", { cause }); }
  function readJson(file: string): unknown {
    const entry = entries[file];
    if (!entry) throw new Error(`BUSINESS_PLUGIN_MISSING_FILE ${file}`);
    try { return JSON.parse(strFromU8(entry)) as unknown; }
    catch (cause) { throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST", { cause }); }
  }
  if (!entries["plugin.json"]) throw new Error("BUSINESS_PLUGIN_PACKAGE_REQUIRED");
  const metadata = parsePackage(readJson("plugin.json"));
  for (const file of Object.keys(entries)) {
    if (!file.includes("/") || file.endsWith("/")) continue;
    if (file === metadata.backend?.archive || (metadata.frontend && file.startsWith("frontend/"))) continue;
    throw new Error("BUSINESS_PLUGIN_UNSUPPORTED_MODULE");
  }
  let backend: BackendArchive | undefined;
  if (metadata.backend) {
    const data = entries[metadata.backend.archive];
    if (!data) throw new Error("BUSINESS_PLUGIN_MISSING_BACKEND");
    checkBackendZip(data);
    backend = { name: metadata.backend.archive.slice("backend/".length), bytes: data };
  }
  if (!metadata.frontend) return { metadata, backend, source: undefined, localization: undefined, dependencies: [] };
  const manifest = frontendManifest.parse(readJson(metadata.frontend.manifest));
  const [plugin] = manifest.plugins;
  const [instance] = composition.parse(readJson("frontend/" + manifest.composition)).instances;
  const { dependencies } = z.object({ dependencies: z.array(z.object({ name: z.string().min(1) })) }).parse(readJson("frontend/" + manifest.dependencies));
  if (plugin.id !== instance.pluginId || plugin.path !== `plugins/${plugin.id}`) {
    throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
  }
  const prefix = `frontend/${plugin.path}/`;
  const files = new Map<string, Uint8Array>();
  for (const [file, content] of Object.entries(entries)) {
    if (file.startsWith(prefix) && !file.endsWith("/")) files.set(file.slice(prefix.length), content);
  }
  const source: BusinessPluginSource = { pluginId: plugin.id, placement: instance.placement, files };
  return { metadata, source, backend, localization: plugin.localization, dependencies };
}
