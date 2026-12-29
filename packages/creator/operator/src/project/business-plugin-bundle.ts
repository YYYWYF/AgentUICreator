import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { businessProjectState } from "./business-plugin-recovery";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildLayoutRefIndex, collectAppUIPluginLocations, type AppUIModel, type AppUIPluginNode } from "../framework/contracts/app-ui-model";
import { writeGeneratedPluginRegistry } from "../generate-plugin-registry";
import { projectRelativePath, resolveAgentUIProjectPaths, operatorConfigForPaths } from "./agent-ui-project-paths";
import { applyAppUIOperations, type AppUIOperation } from "./app-ui-operations";
import { businessRowSpace, checkBusinessPlacement, type BusinessPlacement } from "./business-plugin-placement";
import { planBusinessDirectory, validateBusinessSource, writeBusinessDirectories, type BusinessPluginSource, type BusinessWriteProgress } from "./business-plugin.js";
import { planBusinessDependencies, resourceDestination, type BusinessDependency } from "./business-plugin-resources.js";
import { isVisualAsset, planDefaultPluginInsertion, pluginMoveContractsForGeneration } from "./creator-action-planners";
import { resourcePaths } from "./optional-resource-paths";
import { verifyPluginChildSlots } from "./plugin-child-slot-verifier";
import { verifyPluginStyles } from "./plugin-style-verifier";
import { verifyPluginPortalImports } from "./plugin-portal-verifier";
import { pathExists } from "./plugin-assets";
import { businessResourceWrites, checkBusinessImplementation, type BusinessReference } from "./business-plugin-reuse.js";
import { commitPluginOperations, inspectPluginComposition, nextPluginInstanceId } from "./plugin-commands";
import { collectPluginProjectFacts, generatePluginRegistryFromFacts } from "./registry-generator";
import { assertNoSymbolicLinkTraversal, resolveProjectPath } from "./source-registry/path-policy";
import type { PluginProjectFacts } from "./types";

type Group = ReturnType<typeof planBusinessDirectory>;
type Preview = Awaited<ReturnType<typeof inspectPluginComposition>>;
type Decision = { reason?: string; afterPluginId?: string | undefined; size?: string | undefined };

async function copyHostServices(from: string, to: string, staged: Set<string>, root: string, sourceRoot: string) {
  const entries = await readdir(from, { withFileTypes: true }).catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  });
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await copyHostServices(src, dst, staged, root, sourceRoot);
    } else if (entry.isFile() && /\.[cm]?tsx?$/u.test(entry.name)) {
      const key = projectRelativePath(sourceRoot, src);
      if (staged.has(key)) continue;
      await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, src));
      await mkdir(path.dirname(dst), { recursive: true });
      await writeFile(dst, await readFile(src), { flag: "wx" });
    }
  }
}

/** List the Host's local and ancestor package directories in resolution order. */
export function previewModulePaths(root: string, paths = path): string[] {
  const directories: string[] = [];
  let current = paths.resolve(root);
  while (true) {
    if (paths.basename(current) !== "node_modules") directories.push(paths.join(current, "node_modules"));
    const parent = paths.dirname(current);
    if (current === parent) return directories;
    current = parent;
  }
}

/** Mirror lookup precedence so a partial local install can still resolve hoisted dependencies. */
export async function stageHostModules(root: string, temp: string): Promise<string> {
  let stage = temp;
  for (const modules of previewModulePaths(root).reverse()) {
    if (!await pathExists(modules)) continue;
    stage = path.join(stage, "app");
    await mkdir(stage);
    await symlink(modules, path.join(stage, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  }
  return stage;
}

/** Run the existing static analyzers without installing or importing archive code in the host. */
async function incomingFacts(root: string, groups: Group[], ids: string[], host: PluginProjectFacts, sourceRoot: string) {
  const temp = await mkdtemp(path.join(tmpdir(), "za38-bundle-"));
  try {
    const stage = await stageHostModules(root, temp);
    await writeFile(path.join(stage, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "Bundler" } }));
    await writeFile(path.join(stage, "package.json"), "{}");
    const paths = resolveAgentUIProjectPaths(stage, { sourceRoot: "src/agent-ui" });
    const config = operatorConfigForPaths(paths);
    const staged = new Set<string>();
    for (const group of groups) {
      for (const { file, bytes } of group.entries) {
        const key = projectRelativePath(sourceRoot, file);
        staged.add(key);
        const dest = resolveProjectPath(paths.sourceRoot, key, "Business preview");
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, bytes, { flag: "wx" });
      }
    }
    await copyHostServices(path.join(sourceRoot, "services"), path.join(paths.sourceRoot, "services"), staged, root, sourceRoot);
    const facts = await collectPluginProjectFacts(stage, config, paths);
    const selected = facts.assets.filter(asset => ids.includes(asset.pluginId));
    if (selected.some(asset => facts.definitionIssuesByPath.has(asset.definitionPath))) {
      throw new Error("plugin-definition-unavailable");
    }
    const issues = [
      ...await verifyPluginChildSlots(stage, selected),
      ...await verifyPluginStyles(stage, paths.pluginsRoot, selected),
      ...await verifyPluginPortalImports(stage, paths.pluginsRoot, selected),
    ];
    if (issues.length || selected.length !== ids.length || selected.some(asset => asset.application || asset.ownership !== "project_source")
      || [...facts.dataMessageUIIssues, ...facts.declarations.issues].some(issue => ids.includes(issue.pluginId ?? ""))) {
      throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE");
    }
    const seamPaths = new Map<string, Set<string>>();
    for (const map of [host.declarations.seamPaths, facts.declarations.seamPaths]) {
      for (const [service, files] of map) {
        const merged = seamPaths.get(service) ?? new Set<string>();
        for (const file of files) merged.add(file);
        seamPaths.set(service, merged);
      }
    }
    return {
      ...host, assets: [...host.assets, ...selected],
      declarations: {
        ...host.declarations,
        plugins: [...host.declarations.plugins, ...facts.declarations.plugins.filter(item => ids.includes(item.pluginId))],
        legacyOptionalInject: new Map([...(host.declarations.legacyOptionalInject ?? []), ...(facts.declarations.legacyOptionalInject ?? [])]),
        seamPaths,
      },
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** A required child slot cannot pass admission in an intermediate empty state. */
function requiredGroup(
  source: BusinessPluginSource, pending: Set<BusinessPluginSource>, facts: PluginProjectFacts, locations: Preview["locations"],
) {
  const members = new Set<BusinessPluginSource>();
  function build(item: BusinessPluginSource): AppUIPluginNode {
    if (members.has(item)) throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
    members.add(item);
    const { pluginId } = item;
    const node: AppUIPluginNode = { id: nextPluginInstanceId(pluginId, locations), pluginId, enabled: true };
    const asset = facts.assets.find(entry => entry.pluginId === pluginId)!;
    for (const [slot, contract] of Object.entries(asset.childSlots ?? {})) {
      if (contract.optional) continue;
      const child = [...pending].find(candidate => {
        if (candidate.placement.type !== "plugin_slot"
          || candidate.placement.parentPluginId !== pluginId || candidate.placement.slot !== slot) return false;
        const childAsset = facts.assets.find(entry => entry.pluginId === candidate.pluginId);
        if (!childAsset) return false;
        return (contract.mode === "renderer") === Boolean(childAsset.manifest.requiresRenderScope)
          && (!contract.accepts || childAsset.manifest.capabilities?.some(cap => contract.accepts!.anyOfCapabilities.includes(cap)) === true);
      });
      if (child) node.slots = { ...node.slots, [slot]: [build(child)] };
    }
    return node;
  }
  return { plugin: build(source), members };
}

/** Retry blocked children and consumers after a parent or service has become available. */
async function planComposition(preview: Preview, sources: BusinessPluginSource[], facts: PluginProjectFacts) {
  let model = preview.model;
  let generation = await generatePluginRegistryFromFacts(model, facts);
  const operations: AppUIOperation[] = [];
  const decisions = new Map<string, Decision>();
  const pending = new Set(sources.filter(item => item.placement.type !== "none")
    .sort((a, b) => Number(a.placement.type === "relative") - Number(b.placement.type === "relative")));
  let resized = false;
  while (pending.size) {
    const before = pending.size;
    for (const source of pending) {
      const { pluginId, placement } = source;
      const asset = facts.assets.find(item => item.pluginId === pluginId)!;
      const locations = collectAppUIPluginLocations(model);
      const { plugin, members } = requiredGroup(source, pending, facts, locations);
      let next: AppUIOperation[];
      let candidate: AppUIModel;
      const decision: Decision = {};
      try {
        const target = checkBusinessPlacement(placement, asset.manifest, locations, facts.assets);
        if (target?.slot) {
          next = [{ type: "insert_plugin", target: target.slot, plugin }];
          decision.afterPluginId = target.afterPluginId;
        } else if (placement.type === "application") {
          next = [{ type: "insert_plugin", target: { type: "application" }, plugin }];
        } else if (target?.sibling && !resized) {
          const slotRef = buildLayoutRefIndex(model.root).byPath.get(target.sibling.path);
          if (!slotRef) throw new Error("BUSINESS_PLUGIN_MANUAL");
          next = [{ type: "insert_plugin", plugin, index: target.sibling.index, target: { type: "layout_slot", slotRef } }];
        } else if (placement.type === "relative" && !resized) {
          if (placement.relation === "before" || placement.relation === "after") {
            decision.size = businessRowSpace(model, placement.anchorPluginId, locations, asset.authoring?.recommendedSize?.width);
          }
          if (!decision.size) throw new Error("BUSINESS_PLUGIN_SPACE_UNKNOWN");
          next = planDefaultPluginInsertion(model, { type: "insert_plugin_default", plugin }, generation,
            { skipServiceReadiness: true }).operations;
        } else {
          throw new Error("BUSINESS_PLUGIN_MANUAL");
        }
        // Layout refs always belong to the original transaction snapshot.
        candidate = applyAppUIOperations(preview.model, [...operations, ...next], {
          pluginMoveContracts: pluginMoveContractsForGeneration(generation),
        });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        const code = "code" in error ? String(error.code) : error.message;
        if (!/^[A-Z_]+$/u.test(code)) throw error;
        const details = "details" in error ? error.details : undefined;
        const reason = details && typeof details === "object" && "reason" in details ? String(details.reason) : code;
        decisions.set(pluginId, { reason });
        continue;
      }
      const result = await generatePluginRegistryFromFacts(candidate, facts);
      const issue = result.errors[0] ?? result.serviceDependencies.issues.find(item =>
        !generation.serviceDependencies.issues.some(old => old.code === item.code && old.message === item.message));
      if (issue) {
        decisions.set(pluginId, { reason: [issue.code, issue.service].filter(Boolean).join(" ") });
        continue;
      }
      for (const item of members) {
        decisions.set(item.pluginId, item === source ? decision : {});
        pending.delete(item);
      }
      operations.push(...next);
      model = candidate;
      generation = result;
      if (placement.type === "relative") resized = true;
    }
    if (before === pending.size) break;
  }
  return { operations, decisions, locations: collectAppUIPluginLocations(model) };
}

function compatibleSlots(pluginId: string, projected: Preview["locations"], facts: PluginProjectFacts) {
  const asset = facts.assets.find(item => item.pluginId === pluginId);
  if (!isVisualAsset(asset)) return [];
  // Free only this suggestion for the capacity check. Replanning without it
  // could drop a required parent or give its single slot to a later child.
  const current = projected.find(item => item.plugin.pluginId === pluginId);
  const locations = current ? projected.filter(item => item !== current && !item.path.startsWith(current.path + "."))
    .map(item => {
      const { target } = current;
      if (target.type !== "plugin_slot" || item.plugin.id !== target.parentInstanceId) return item;
      const { slots } = item.plugin;
      const children = (slots?.[target.slot] ?? []).filter(child => child.id !== current.plugin.id);
      return { ...item, plugin: { ...item.plugin, slots: { ...slots, [target.slot]: children } } };
    }) : projected;
  const slots: string[] = [];
  for (const parent of facts.assets) {
    if (parent.pluginId === pluginId) continue;
    for (const slot of Object.keys(parent.childSlots ?? {})) {
      try {
        checkBusinessPlacement({ type: "plugin_slot", parentPluginId: parent.pluginId, slot }, asset.manifest, locations, facts.assets);
        slots.push(parent.pluginId + "." + slot);
      } catch (error) {
        if (!(error instanceof Error) || (!("code" in error) && error.message !== "BUSINESS_PLUGIN_PARENT_UNAVAILABLE")) throw error;
      }
    }
  }
  return slots;
}

/** Preview all selected files, dependencies and activation changes before a single confirmation. */
export async function planBusinessBundleInstall(
  root: string, businessId: string, sources: (BusinessPluginSource & { resources?: string[] })[],
  resources: Map<string, Uint8Array>, dependencies: (BusinessDependency & { plugins?: string[] })[],
  history: BusinessReference[] = [], restore: string[] = [],
) {
  const ids = sources.map(item => item.pluginId);
  if (!ids.length || new Set(ids).size !== ids.length || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(businessId)) {
    throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
  }
  const { paths, config } = await resourcePaths(root);
  const initial = await businessProjectState(root);
  if (initial.journal !== null) throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED");
  const preview = await inspectPluginComposition(root);
  const groups = sources.map(source => {
    validateBusinessSource(source);
    return planBusinessDirectory(root, path.join(paths.pluginsRoot, source.pluginId), source.files);
  });
  const shared = new Map<string, Map<string, Uint8Array>>();
  const mappings = new Map<string, string>();
  for (const [key, bytes] of resources) {
    const dest = resourceDestination(businessId, key);
    const base = dest.split("/").slice(0, 3).join("/");
    const file = dest.slice(base.length + 1);
    const files = shared.get(base) ?? new Map<string, Uint8Array>();
    if (files.has(file)) throw new Error("BUSINESS_PLUGIN_CONFLICT");
    files.set(file, bytes);
    shared.set(base, files);
    mappings.set(key, projectRelativePath(root, path.join(paths.sourceRoot, dest)));
  }
  const resourceGroups = [...shared].map(([folder, files]) => planBusinessDirectory(root, path.join(paths.sourceRoot, folder), files));
  const owned = new Set(history.filter(ref => ref.businessId === businessId).flatMap(ref => ref.resources));
  const candidates = sources.map((source, i) => {
    const group = groups[i]!;
    const refs = history.filter(ref => ref.pluginId === source.pluginId);
    const previous = refs.find(ref => ref.businessId === businessId);
    const instances = preview.locations.filter(({ plugin }) => plugin.pluginId === source.pluginId);
    const wasPlaced = refs.some(ref => ref.layoutStatus === "placed");
    const preserve = instances.length > 0 || (!restore.includes(source.pluginId) && (wasPlaced || !!previous));
    const packages = dependencies.filter(dep => !dep.plugins || dep.plugins.includes(source.pluginId))
      .map(({ name, range }) => ({ name, range: range ?? "*" }));
    const files = (source.resources ?? []).map(key => {
      const destination = mappings.get(key);
      if (!destination) throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
      return destination;
    });
    return { group, source, refs, previous, instances, wasPlaced, preserve, packages, files };
  });
  async function checkTargets() {
    const writes: (Group & { extend?: boolean })[] = [];
    for (const { group, refs, files, packages } of candidates) {
      const owner = await checkBusinessImplementation(root, group, businessId, refs, files, packages);
      if (!owner) writes.push(group);
    }
    for (const group of resourceGroups) {
      const change = await businessResourceWrites(root, group, owned);
      if (change.entries.length) writes.push(change);
    }
    await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, paths.generatedPluginRegistryPath));
    return writes;
  }
  const writes = await checkTargets();
  const host = await collectPluginProjectFacts(root, config, paths);
  for (const { source, refs, instances } of candidates) {
    const assets = host.assets.filter(asset => asset.pluginId === source.pluginId);
    const [asset] = assets;
    const reusable = assets.length === 1 && asset?.directory === source.pluginId && !asset.application
      && asset.ownership === "project_source" && !host.definitionIssuesByPath.has(asset.definitionPath);
    if (refs.length ? !reusable : assets.length > 0 || instances.length > 0) {
      throw new Error("BUSINESS_PLUGIN_CONFLICT", { cause: source.pluginId });
    }
  }
  const newIds = candidates.filter(item => !item.refs.length).map(item => item.source.pluginId);
  const facts = newIds.length ? await incomingFacts(root, [...groups, ...resourceGroups], newIds, host, paths.sourceRoot) : host;
  const active = candidates.filter(item => !item.preserve).map(item => item.source);
  const { decisions, operations, locations } = await planComposition(preview, active, facts);
  const priorDependencies = history.filter(ref => ids.includes(ref.pluginId)).flatMap(ref => ref.dependencies);
  const npm = await planBusinessDependencies(root, [...dependencies, ...priorDependencies]);
  async function checkOutputs() {
    if (!isDeepStrictEqual(initial, await businessProjectState(root))) throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
  }
  async function checkPreview() {
    await checkOutputs();
    const current = await resourcePaths(root);
    if (current.paths.appUIModelPath !== paths.appUIModelPath || current.paths.pluginsRoot !== paths.pluginsRoot
      || await readFile(paths.appUIModelPath, "utf8") !== preview.source) throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
    await checkTargets();
  }
  return {
    initial: initial.outputs, async checkPreview() { await checkPreview(); await npm.checkPreview(); },
    layout: preview.relative,
    changes: writes.length > 0 || operations.length > 0 || npm.changes,
    /** Keep the accepted composition intact until the user changes a placement. */
    async placementSlots(pluginId: string, overrides: ReadonlyMap<string, BusinessPlacement>) {
      const current = candidates.find(item => item.source.pluginId === pluginId);
      if (!current || current.instances.length || current.source.placement.type === "application") return [];
      let projected = locations;
      if (overrides.size) {
        const trial: BusinessPluginSource[] = [];
        for (const { source, instances, preserve } of candidates) {
          const placement = overrides.get(source.pluginId);
          if (instances.length || (preserve && !placement)) continue;
          trial.push(placement ? { ...source, placement } : source);
        }
        projected = (await planComposition(preview, trial, facts)).locations;
      }
      return compatibleSlots(pluginId, projected, facts);
    },
    items: candidates.map(({ source, group, refs, instances, preserve, previous, wasPlaced, files, packages }) => {
      const { pluginId } = source;
      const declaration = facts.declarations.plugins.find(item => item.pluginId === pluginId);
      const decision = decisions.get(pluginId);
      const adjustable = !instances.length && source.placement.type !== "application"
        && isVisualAsset(facts.assets.find(asset => asset.pluginId === pluginId));
      const slots = adjustable && !preserve && (decision?.reason || source.placement.type === "none")
        ? compatibleSlots(pluginId, locations, facts) : [];
      const owner = refs.find(ref => !ref.sharedFrom)?.businessId;
      const layoutStatus: BusinessReference["layoutStatus"] = instances.length || wasPlaced || (decision && !decision.reason)
        ? "placed" : preserve && previous ? previous.layoutStatus : decision?.reason ? "pendingManual" : "notPlaced";
      return {
        pluginId, target: group.target, adjustable, slots: slots.length ? slots : undefined, ...decision,
        owner, preserve, instances: instances.length, disabled: instances.filter(item => !item.plugin.enabled).length,
        layoutStatus, files: group.entries.map(item => group.target + "/" + item.relative),
        resources: files, dependencies: packages,
        provides: declaration?.provides ?? [], inject: declaration?.inject ?? [],
      };
    }),
    mappings, npm,
    async apply(run?: Parameters<typeof npm.apply>[0], progress?: BusinessWriteProgress & {
      dependencies(): Promise<void>;
      verify(): Promise<void>;
      prepared(transactionId: string | null, changes: readonly { relativePath: string; after: string }[]): Promise<void>;
    }) {
      await checkPreview();
      const resolved = await npm.apply(run);
      if (npm.changes) await checkPreview();
      await progress?.dependencies();
      if (!operations.length && !writes.length) return resolved;
      const verify = async (journalPrepared = false) => {
        if (journalPrepared) {
          if (!isDeepStrictEqual(initial.outputs, (await businessProjectState(root)).outputs)) throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
        } else await checkOutputs();
        await progress?.verify();
        for (const group of [...groups, ...resourceGroups]) {
          for (const entry of group.entries) {
            await assertNoSymbolicLinkTraversal(root, group.target + "/" + entry.relative);
            if (!(await readFile(entry.file)).equals(entry.bytes)) throw new Error("BUSINESS_PLUGIN_CONFLICT", { cause: group.target });
          }
        }
      };
      await writeBusinessDirectories(root, newIds, writes, async () => {
        await verify();
        if (operations.length) {
          await commitPluginOperations(root, preview.source, operations, {
            onPrepared: progress?.prepared, beforeCommit: () => verify(true),
          });
        } else {
          await writeGeneratedPluginRegistry(root, {
            initializeApplications: false, validatePluginId: ids,
            beforeRegistryWrite: async (relativePath, after) => {
              await progress?.prepared(null, [{ relativePath, after }]);
              await verify();
            },
          });
        }
      }, progress);
      return resolved;
    },
  };
}
