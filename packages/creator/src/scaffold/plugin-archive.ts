import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { z } from "zod";
import type { BusinessPluginSource, exportBusinessPlugins } from "@za38.03/agent-ui-creator/project/dev";

const businessId = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const backendPath = /^backend\/[^<>:"/\\|?*\u0000-\u001f]+\.[zZ][iI][pP]$/u;
export const maxArchiveBytes = 256 * 1024 * 1024;

function invalidArchivePart(part: string): boolean {
  return !part || /[<>:"\\|?*\u0000-\u001f\u007f-\u009f]|[. ]$/u.test(part)
    || /^(?:con|prn|aux|nul|com\d|lpt\d|\.env)(?:\.|$)|^(?:\.git|\.npmrc|\.pypirc|__proto__|constructor|prototype|id_rsa|id_ed25519)$|\.(?:pem|key|p12|pfx)$/u.test(part);
}

/** The inner filename must also survive validation when read from the outer archive. */
export function validBackendZipName(name: string): boolean {
  return backendPath.test("backend/" + name) && !invalidArchivePart(name.normalize("NFC").toLowerCase());
}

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
  plugins: z.array(z.object({
    id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u), path: z.string(), required: z.boolean(),
    services: z.object({ provides: z.array(z.string()), inject: z.array(z.string()) }).optional(),
    localization: localization.optional(), resources: z.array(z.string()).optional(),
  })).min(1),
  composition: z.literal("composition.json"),
  dependencies: z.literal("dependencies.json"),
});
export const placementSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("plugin_slot"), parentPluginId: z.string().min(1), slot: z.string().min(1) }),
  z.object({ type: z.literal("relative"), anchorPluginId: z.string().min(1), relation: z.enum(["before", "after", "above", "below"]) }),
  z.object({ type: z.literal("sibling"), anchorPluginId: z.string().min(1), relation: z.enum(["before", "after"]) }),
  z.object({ type: z.literal("application") }),
  z.object({ type: z.literal("none") }),
]);
const internal = z.strictObject({ type: z.literal("plugin_slot"), parentKey: z.string().min(1), slot: z.string().min(1) });
const composition = z.object({
  schemaVersion: z.literal(1),
  instances: z.array(z.object({
    key: z.string().min(1), pluginId: z.string(), placement: z.union([placementSchema, internal]),
  })).min(1),
});
const dependencyManifest = z.object({
  dependencies: z.array(z.object({ name: z.string().min(1), range: z.string().optional(), plugins: z.array(z.string()).min(1).optional() })),
});

type FrontendPlugin = {
  name: string; version: string; files: Map<string, Uint8Array>;
  manifest: z.infer<typeof frontendManifest>;
  composition: z.infer<typeof composition>;
  dependencies: z.infer<typeof dependencyManifest>;
  bundle?: boolean;
};

function invalid(): never { throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST"); }

function parseManifest<T>(schema: z.ZodType<T>, value: unknown, checkVersion = false): T {
  if (checkVersion && value && typeof value === "object" && "schemaVersion" in value && value.schemaVersion !== 1) {
    throw new Error("BUSINESS_PLUGIN_UNSUPPORTED_VERSION");
  }
  const result = schema.safeParse(value);
  if (!result.success) invalid();
  return result.data;
}

/** Resolve package-local keys independently of array order or host instance IDs. */
function resolveInstances(manifest: FrontendPlugin["manifest"], data: FrontendPlugin["composition"]) {
  const ids = new Set(manifest.plugins.map(item => item.id));
  const keys = new Map(data.instances.map(item => [item.key, item.pluginId]));
  if (ids.size !== manifest.plugins.length || keys.size !== data.instances.length || keys.size !== ids.size) invalid();
  const result = new Map<string, BusinessPluginSource["placement"]>();
  for (const { pluginId, placement } of data.instances) {
    if (!ids.has(pluginId) || result.has(pluginId)) invalid();
    if ("parentKey" in placement) {
      const parentPluginId = keys.get(placement.parentKey) ?? invalid();
      result.set(pluginId, { type: "plugin_slot", parentPluginId, slot: placement.slot });
    } else {
      if ("parentPluginId" in placement && ids.has(placement.parentPluginId)) invalid();
      result.set(pluginId, placement);
    }
  }
  for (const id of ids) {
    const seen = new Set<string>();
    let current: string | undefined = id;
    while (current && result.has(current)) {
      if (seen.has(current)) invalid();
      seen.add(current);
      const ref: BusinessPluginSource["placement"] = result.get(current)!;
      current = "parentPluginId" in ref ? ref.parentPluginId : "anchorPluginId" in ref ? ref.anchorPluginId : undefined;
    }
  }
  return result;
}

/** Merge resource and dependency ownership while keeping the original single-plugin ZIP layout. */
export function assembleFrontend(exports: Awaited<ReturnType<typeof exportBusinessPlugins>>, optional: Set<string>): FrontendPlugin {
  const ids = new Set(exports.map(item => item.manifest.plugins[0].id));
  const files = new Map<string, Uint8Array>();
  const dependencies = new Map<string, { name: string; range: string; plugins: string[] }>();
  const plugins = exports.map(item => {
    const entry = item.manifest.plugins[0];
    for (const [key, bytes] of item.files) files.set(entry.path + "/" + key, bytes);
    for (const [key, bytes] of item.resources) files.set(key, bytes);
    for (const dep of item.dependencies.dependencies) {
      const name = dep.name;
      const range = "range" in dep && typeof dep.range === "string" ? dep.range : "*";
      const record = dependencies.get(name) ?? { name, range, plugins: [] };
      record.plugins.push(entry.id);
      dependencies.set(name, record);
    }
    return { ...entry, required: !optional.has(entry.id), ...(item.resources.size > 0 && { resources: [...item.resources.keys()] }) };
  });
  const instances = exports.map(item => {
    const instance = item.composition.instances[0]!;
    const placement = instance.placement;
    return placement.type === "plugin_slot" && ids.has(placement.parentPluginId)
      ? { ...instance, placement: { type: "plugin_slot" as const, parentKey: placement.parentPluginId, slot: placement.slot } }
      : instance;
  });
  const first = exports[0] ?? invalid();
  const manifest = parseManifest(frontendManifest, { ...first.manifest, plugins }, true);
  const data = parseManifest(composition, { schemaVersion: 1, instances }, true);
  const placements = resolveInstances(manifest, data);
  const requiredPlugins = manifest.plugins.filter(item => item.required);
  if (!requiredPlugins.length) throw new Error("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY");
  const optionalIds = new Set(manifest.plugins.filter(item => !item.required).map(item => item.id));
  const requiredProvided = new Set(requiredPlugins.flatMap(item => item.services?.provides ?? []));
  const optionalProvided = new Set(manifest.plugins.filter(item => !item.required).flatMap(item => item.services?.provides ?? []));
  const requiredChildren = new Set<string>();
  const optionalChildren = new Set<string>();
  for (const item of exports) {
    const id = item.manifest.plugins[0].id;
    const placement = placements.get(id)!;
    const anchor = "parentPluginId" in placement ? placement.parentPluginId
      : "anchorPluginId" in placement ? placement.anchorPluginId : undefined;
    if (!optionalIds.has(id) && anchor && optionalIds.has(anchor)) {
      throw new Error("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY", { cause: `${id} → ${anchor}` });
    }
    if (placement.type === "plugin_slot") {
      const key = placement.parentPluginId + "." + placement.slot;
      if (item.compatibleSlots.includes(key)) (optionalIds.has(id) ? optionalChildren : requiredChildren).add(key);
    }
  }
  for (const item of exports) {
    const id = item.manifest.plugins[0].id;
    if (optionalIds.has(id) || placements.get(id)?.type === "none") continue;
    for (const slot of item.requiredSlots) {
      const key = id + "." + slot;
      if (optionalChildren.has(key) && !requiredChildren.has(key)) {
        throw new Error("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY", { cause: key });
      }
    }
  }
  for (const item of requiredPlugins) {
    for (const service of item.services?.inject ?? []) {
      if (optionalProvided.has(service) && !requiredProvided.has(service)) {
        throw new Error("BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY", { cause: `${item.id} → ${service}` });
      }
    }
  }
  return { name: first.name, version: first.version, manifest, composition: data, dependencies: { dependencies: [...dependencies.values()] }, files, bundle: true };
}

export interface BackendArchive { name: string; bytes: Uint8Array }

const encode = (value: unknown) => strToU8(JSON.stringify(value, null, 2) + "\n");

export function checkBackendZip(bytes: Uint8Array) {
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
  if (backend && !validBackendZipName(backend.name)) throw new Error("BUSINESS_PLUGIN_INVALID_BACKEND");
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
    const prefix = plugin.bundle ? "frontend/" : `frontend/${plugin.manifest.plugins[0]!.path}/`;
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
  try {
    const seen = new Set<string>();
    let total = 0;
    if (bytes.length > maxArchiveBytes) throw new Error("BUSINESS_PLUGIN_INVALID_ZIP");
    entries = unzipSync(bytes, { filter({ name, originalSize, size, compression }) {
      const key = name.normalize("NFC").toLowerCase().replace(/\/$/u, "");
      total += originalSize;
      if ((compression === 0 && size !== originalSize) || seen.size >= 10000 || total > maxArchiveBytes || seen.has(key)
        || key.split("/").some(invalidArchivePart)) {
        throw new Error("BUSINESS_PLUGIN_INVALID_ZIP");
      }
      seen.add(key);
      return true;
    } });
    let actual = 0;
    for (const content of Object.values(entries)) {
      actual += content.byteLength;
      if (actual > maxArchiveBytes) throw new Error("BUSINESS_PLUGIN_INVALID_ZIP");
    }
  }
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
  if (!metadata.frontend) return { metadata, backend, source: undefined, localization: undefined, dependencies: [], plugins: [], resources: new Map<string, Uint8Array>() };
  const manifest = parseManifest(frontendManifest, readJson(metadata.frontend.manifest), true);
  const placements = resolveInstances(manifest, parseManifest(composition, readJson("frontend/" + manifest.composition), true));
  const { dependencies } = parseManifest(dependencyManifest, readJson("frontend/" + manifest.dependencies));
  if (dependencies.some(dep => dep.plugins?.some(id => !placements.has(id)))) invalid();
  const allowedFrontendFiles = new Set([
    metadata.frontend.manifest,
    "frontend/" + manifest.composition,
    "frontend/" + manifest.dependencies,
  ]);
  const allowedPluginPrefixes: string[] = [];
  const resources = new Map<string, Uint8Array>();
  const plugins = manifest.plugins.map(plugin => {
    if (plugin.path !== `plugins/${plugin.id}`) invalid();
    for (const key of plugin.resources ?? []) {
      const archivePath = "frontend/" + key;
      allowedFrontendFiles.add(archivePath);
      resources.set(key, entries[archivePath] ?? invalid());
    }
    const prefix = `frontend/${plugin.path}/`;
    allowedPluginPrefixes.push(prefix);
    const files = new Map<string, Uint8Array>();
    for (const [file, content] of Object.entries(entries)) {
      if (file.startsWith(prefix) && !file.endsWith("/")) files.set(file.slice(prefix.length), content);
    }
    const source: BusinessPluginSource = { pluginId: plugin.id, placement: placements.get(plugin.id)!, files };
    return { ...plugin, source };
  });
  for (const file of Object.keys(entries)) {
    if (!file.startsWith("frontend/") || file.endsWith("/")) continue;
    if (allowedFrontendFiles.has(file) || allowedPluginPrefixes.some(prefix => file.startsWith(prefix))) continue;
    throw new Error("BUSINESS_PLUGIN_UNSUPPORTED_MODULE");
  }
  return { metadata, source: plugins[0]!.source, backend, localization: plugins[0]!.localization, dependencies, plugins, resources };
}
