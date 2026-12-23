import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { parseUIPluginManifest } from "../framework/contracts/ui-plugin";
import { officialPackagePlugin } from "../source-catalog/index.js";
import { projectRelativePath } from "./agent-ui-project-paths";
import { writeGeneratedPluginRegistry } from "../generate-plugin-registry";
import { checkBusinessPlacement, sourcePlacements, type BusinessPlacement } from "./business-plugin-placement.js";
import { collectBusinessResources, resourceDestination } from "./business-plugin-resources";
import { inspectBusinessResources, inspectSharedLocales } from "./business-plugin-locales";
import { collectPluginProjectFacts } from "./registry-generator";
import { TRANSACTION_JOURNAL_PATH } from "./app-ui-transaction";
import { isVisualPluginManifest } from "./creator-action-planners";
import { readCurrentPluginSource } from "./current-plugin-source";
import { resourcePaths } from "./optional-resource-paths";
import { collectPluginAssets, pathExists } from "./plugin-assets";
import { inspectPluginComposition, placeProjectPlugin } from "./plugin-commands";
import { assertNoSymbolicLinkTraversal, resolveProjectPath } from "./source-registry/path-policy";

export interface BusinessPluginSource {
  pluginId: string;
  placement: BusinessPlacement;
  files: Map<string, Uint8Array>;
}

function readBusinessManifest(pluginId: string, files: BusinessPluginSource["files"]) {
  const manifestFile = files.get("manifest.json");
  if (!manifestFile || !files.has("definition.ts")) throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE");
  const manifest = parseUIPluginManifest(JSON.parse(new TextDecoder().decode(manifestFile)) as unknown);
  if (manifest.id !== pluginId || officialPackagePlugin(pluginId) || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(pluginId)) {
    throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE");
  }
  const placement = manifest.authoring?.defaultPlacement;
  if (manifest.application?.gate || (!isVisualPluginManifest(manifest) && placement)) {
    throw new Error("BUSINESS_PLUGIN_SLOT_SOURCE_REQUIRED");
  }
  return { manifest, placement };
}

/** Report one candidate per project-owned plugin, including unplaced plugins. */
export async function listBusinessPlugins(root: string) {
  const { paths, config } = await resourcePaths(root);
  const { assets } = await collectPluginAssets(root, paths, config);
  const { locations } = await inspectPluginComposition(root);
  return assets.filter(asset => asset.ownership === "project_source" && !asset.application && !officialPackagePlugin(asset.pluginId))
    .map(({ pluginId, name, manifest }) => {
      const selected = locations.filter(item => item.plugin.pluginId === pluginId);
      return {
        pluginId, name, version: manifest.version,
        status: !selected.length ? "unplaced" : selected.some(item => item.plugin.enabled) ? "enabled" : "disabled",
      };
    });
}

/** Export one project-owned directory. All keys are relative to the plugin root. */
export async function exportBusinessPlugin(root: string, pluginId: string) {
  const [plugin] = await exportBusinessPlugins(root, [pluginId]);
  return plugin!;
}

/** Analyze the project once, including unplaced parents in the selection. */
export async function exportBusinessPlugins(root: string, ids: string[], businessId?: string) {
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error("BUSINESS_PLUGIN_CONFLICT");
  const { paths, config } = await resourcePaths(root);
  const facts = await collectPluginProjectFacts(root, config, paths);
  const { assets } = facts;
  const { locations } = await inspectPluginComposition(root);
  const exported = await Promise.all(ids.map(async pluginId => {
    const matches = assets.filter(item => item.pluginId === pluginId);
    if (matches.length > 1) throw new Error("BUSINESS_PLUGIN_CONFLICT");
    const [asset] = matches;
    if (!asset || asset.directory !== pluginId || asset.ownership !== "project_source" || asset.application) {
      throw new Error("BUSINESS_PLUGIN_SLOT_SOURCE_REQUIRED");
    }

    const directory = path.join(paths.pluginsRoot, asset.directory);
    await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, directory));
    const files = await readCurrentPluginSource(directory, name => !name.startsWith(".") && name !== "node_modules");
    const { manifest: local, placement: declared } = readBusinessManifest(pluginId, files);
    if (facts.definitionIssuesByPath.has(asset.definitionPath)
      || [...facts.dataMessageUIIssues, ...facts.declarations.issues].some(issue => issue.pluginId === pluginId)) {
      throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE");
    }
    const visual = isVisualPluginManifest(local);
    const requiredSlots = Object.entries(asset.childSlots ?? {}).filter(([, contract]) => !contract.optional).map(([slot]) => slot);
    const compatibleSlots = assets.flatMap(parent => {
      if (parent.pluginId === pluginId) return [];
      return Object.entries(parent.childSlots ?? {}).flatMap(([slot, contract]) =>
        (contract.mode === "renderer") === Boolean(local.requiresRenderScope)
          && local.capabilities?.some(capability => contract.accepts?.anyOfCapabilities.includes(capability))
          ? [parent.pluginId + "." + slot] : []);
    });
    const validDefault = declared?.type === "plugin_slot" && !compatibleSlots.includes(declared.parentPluginId + "." + declared.slot)
      ? undefined : declared;
    const candidates = visual && !validDefault ? sourcePlacements(pluginId, locations).filter(item =>
      item.type !== "plugin_slot" || compatibleSlots.includes(item.parentPluginId + "." + item.slot)) : [];
    const placement: BusinessPlacement = !visual ? { type: "application" } : validDefault
      ?? (candidates.length === 1 ? candidates[0]! : { type: "none" });
    const origin = !visual ? "application" : validDefault ? "declared" : placement.type === "none" ? "none" : "layout";
    const localResources = inspectBusinessResources(pluginId, files);
    const shared = businessId ? await collectBusinessResources(root, paths.sourceRoot, businessId, pluginId, files) : undefined;
    const resources = shared?.resources ?? new Map<string, Uint8Array>();
    const { localization, missing, noCommonLocale } = inspectSharedLocales(pluginId, resources, localResources);
    const declaration = facts.declarations.plugins.find(item => item.pluginId === pluginId);
    const services = declaration && (declaration.provides.length || declaration.inject.length)
      ? { provides: declaration.provides, inject: declaration.inject } : undefined;
    const manifest = {
      schemaVersion: 1,
      plugins: [{ id: pluginId, path: `plugins/${pluginId}`, required: true, ...(localization && { localization }), ...(services && { services }) }],
      composition: "composition.json",
      dependencies: "dependencies.json",
    } as const;
    const composition = { schemaVersion: 1, instances: [{ key: pluginId, pluginId, placement }] };
    return {
      name: local.name, version: local.version, manifest, composition, candidates, origin, compatibleSlots, requiredSlots,
      dependencies: { dependencies: shared?.dependencies ?? localResources.dependencies }, files, missing, noCommonLocale, resources,
    };
  }));
  if (businessId) {
    const seen = new Map<string, string>();
    for (const item of exported) {
      for (const key of item.resources.keys()) {
        const dest = resourceDestination(businessId, key);
        const prior = seen.get(dest);
        if (prior && prior !== key) throw new Error("BUSINESS_PLUGIN_RESOURCE_INVALID", { cause: `${prior}, ${key}` });
        seen.set(dest, key);
      }
    }
  }
  return exported;
}

export function validateBusinessSource(source: BusinessPluginSource) {
  const { pluginId, files, placement } = source;
  const { manifest, placement: declared } = readBusinessManifest(pluginId, files);
  const applicationOnly = !isVisualPluginManifest(manifest);
  if ((placement.type !== "none" && (placement.type === "application") !== applicationOnly)
      || (placement.type === "relative" && (declared?.type !== "relative"
        || placement.anchorPluginId !== declared.anchorPluginId || placement.relation !== declared.relation))) {
    throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE");
  }
  return { manifest, placement: declared };
}

/** Resolve the target and placement without touching the project until confirmation. */
export async function planBusinessPluginInstall(root: string, source: BusinessPluginSource) {
  const { pluginId, files, placement } = source;
  const { manifest, placement: declared } = validateBusinessSource(source);
  const { paths, config } = await resourcePaths(root);
  const directory = path.join(paths.pluginsRoot, pluginId);
  const target = projectRelativePath(root, directory);
  await assertNoSymbolicLinkTraversal(root, target);
  const preview = await inspectPluginComposition(root);
  const { assets } = await collectPluginAssets(root, paths, config);
  if (await pathExists(directory) || assets.some(asset => asset.pluginId === pluginId)
      || preview.locations.some(({ plugin }) => plugin.pluginId === pluginId)) {
    throw new Error("BUSINESS_PLUGIN_CONFLICT");
  }

  const destination = checkBusinessPlacement(placement, manifest, preview.locations, assets);
  const afterPluginId = destination?.afterPluginId;
  const group = planBusinessDirectory(root, directory, files);
  return {
    target, afterPluginId,
    async apply() {
      const current = await resourcePaths(root);
      if (current.paths.appUIModelPath !== paths.appUIModelPath || current.paths.pluginsRoot !== paths.pluginsRoot
          || await readFile(paths.appUIModelPath, "utf8") !== preview.source) {
        throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
      }
      await writeBusinessDirectories(root, [pluginId], [group], async () => {
        if (placement.type === "none") {
          await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, paths.generatedPluginRegistryPath));
          await writeGeneratedPluginRegistry(root, { initializeApplications: false, validatePluginId: pluginId });
        } else {
          const useDefault = placement.type === "plugin_slot" && declared?.type === "plugin_slot"
            && placement.parentPluginId === declared.parentPluginId && placement.slot === declared.slot;
          await placeProjectPlugin(root, pluginId, preview, useDefault ? undefined : destination);
        }
      });
    },
  };
}

export function planBusinessDirectory(root: string, directory: string, files: Map<string, Uint8Array>) {
  const target = projectRelativePath(root, directory);
  const entries = [...files].map(([relative, bytes]) => ({
    relative, file: resolveProjectPath(directory, relative, "Business plugin file"), bytes,
  }));
  return { target, directory, entries };
}

export interface BusinessWriteProgress {
  created(relative: string, staged?: { file: string; token: string }): Promise<void>;
  published?(): Promise<void>;
}

export function businessStagingPath(token: string) {
  return `.agent-ui/creator/control/business-${token}.tmp`;
}

/** Record the file identity before linking it into the project. A link never replaces a competing file. */
async function publishBusinessFile(
  root: string, file: string, bytes: Uint8Array, written: Map<string, Uint8Array>, progress: BusinessWriteProgress,
) {
  const token = randomUUID();
  const staging = businessStagingPath(token);
  await assertNoSymbolicLinkTraversal(root, staging);
  const temporary = resolveProjectPath(root, staging, "Business staging file");
  await mkdir(path.dirname(temporary), { recursive: true });
  await assertNoSymbolicLinkTraversal(root, staging);
  const handle = await open(temporary, "wx");
  try {
    try { await handle.writeFile(bytes); }
    finally { await handle.close(); }
    const relative = projectRelativePath(root, file);
    await progress.created(relative, { file: temporary, token });
    await assertNoSymbolicLinkTraversal(root, relative);
    await link(temporary, file);
    written.set(file, bytes);
  } finally { await unlink(temporary); }
  await progress.published?.();
}

/** Existing business resource folders can receive new files. Only clean up paths we created. */
export async function writeBusinessDirectories(
  root: string, ids: string[], groups: (ReturnType<typeof planBusinessDirectory> & { extend?: boolean })[], commit: () => Promise<void>,
  progress?: BusinessWriteProgress,
) {
  const directories = new Set<string>();
  const written = new Map<string, Uint8Array>();
  const track = async (directory: string) => {
    directories.add(directory);
    await progress?.created(projectRelativePath(root, directory));
    await progress?.published?.();
  };
  try {
    for (const { target, directory, entries, extend } of groups) {
      await assertNoSymbolicLinkTraversal(root, target);
      const created = await mkdir(path.dirname(directory), { recursive: true });
      if (created) {
        let folder = created;
        await track(folder);
        for (const part of path.relative(created, path.dirname(directory)).split(path.sep).filter(Boolean)) {
          folder = path.join(folder, part);
          await track(folder);
        }
      }
      if (!extend) {
        await mkdir(directory);
        await track(directory);
      }
      for (const { relative, file, bytes } of entries) {
        let folder = directory;
        for (const part of relative.split("/").slice(0, -1)) {
          folder = path.join(folder, part);
          if (directories.has(folder)) continue;
          await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, folder));
          if (extend && await pathExists(folder)) continue;
          await mkdir(folder);
          await track(folder);
        }
        await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, file));
        if (progress) await publishBusinessFile(root, file, bytes, written, progress);
        else await writePluginFile(file, bytes, written);
      }
    }
    await commit();
  } catch (error) {
    if (directories.size || written.size) {
      try {
        await cleanFailedInstall(root, ids, written, directories);
      } catch (cleanupError) {
        throw new Error("BUSINESS_PLUGIN_CLEANUP_INCOMPLETE", {
          cause: new AggregateError([error, cleanupError], groups.map(group => group.target).join(", ")),
        });
      }
    }
    throw error;
  }
}

/** Track even a partial write, so cleanup can compare just the bytes we created. */
async function writePluginFile(file: string, bytes: Uint8Array, written: Map<string, Uint8Array>) {
  const handle = await open(file, "wx");
  let offset = 0;
  try {
    while (offset < bytes.length) {
      const { bytesWritten } = await handle.write(bytes.subarray(offset));
      if (!bytesWritten) throw new Error("BUSINESS_PLUGIN_WRITE_FAILED");
      offset += bytesWritten;
    }
  } finally {
    written.set(file, bytes.subarray(0, offset));
    await handle.close();
  }
}

/** Keep files when a pending layout transaction or a concurrent edit may still need them. */
async function cleanFailedInstall(
  root: string, ids: string[], written: Map<string, Uint8Array>, directories: Set<string>,
) {
  if (await pathExists(path.join(root, TRANSACTION_JOURNAL_PATH))
      || (await inspectPluginComposition(root)).locations.some(({ plugin }) => ids.includes(plugin.pluginId))) {
    throw new Error("BUSINESS_PLUGIN_LAYOUT_UNCERTAIN");
  }
  for (const [file, bytes] of written) {
    await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, file));
    if ((await readFile(file)).equals(bytes)) await unlink(file);
  }
  for (const directory of [...directories].reverse()) {
    await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, directory));
    await rmdir(directory);
  }
}
