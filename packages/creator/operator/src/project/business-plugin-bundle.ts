import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildLayoutRefIndex, collectAppUIPluginLocations, type AppUIPluginNode } from "../framework/contracts/app-ui-model";
import { writeGeneratedPluginRegistry } from "../generate-plugin-registry";
import { projectRelativePath, resolveAgentUIProjectPaths, operatorConfigForPaths } from "./agent-ui-project-paths";
import { applyAppUIOperations, type AppUIOperation } from "./app-ui-operations";
import { businessRowSpace, checkBusinessPlacement } from "./business-plugin-placement";
import { planBusinessDirectory, validateBusinessSource, writeBusinessDirectories, type BusinessPluginSource } from "./business-plugin.js";
import { planBusinessDependencies, resourceDestination, type BusinessDependency } from "./business-plugin-resources.js";
import { planDefaultPluginInsertion, pluginMoveContractsForGeneration } from "./creator-action-planners";
import { resourcePaths } from "./optional-resource-paths";
import { verifyPluginChildSlots } from "./plugin-child-slot-verifier";
import { verifyPluginStyles } from "./plugin-style-verifier";
import { verifyPluginPortalImports } from "./plugin-portal-verifier";
import { pathExists } from "./plugin-assets";
import { commitPluginOperations, inspectPluginComposition, nextPluginInstanceId } from "./plugin-commands";
import { collectPluginProjectFacts, generatePluginRegistryFromFacts } from "./registry-generator";
import { assertNoSymbolicLinkTraversal, resolveProjectPath } from "./source-registry/path-policy";
import type { PluginProjectFacts } from "./types";

type Group = ReturnType<typeof planBusinessDirectory>;
type Preview = Awaited<ReturnType<typeof inspectPluginComposition>>;
type Decision = { reason?: string; afterPluginId?: string | undefined; size?: string | undefined };

/** Run the existing static analyzers without installing or importing archive code in the host. */
async function incomingFacts(groups: Group[], ids: string[], host: PluginProjectFacts, sourceRoot: string) {
  const stage = await mkdtemp(path.join(tmpdir(), "za38-bundle-"));
  try {
    await writeFile(path.join(stage, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "Bundler" } }));
    await writeFile(path.join(stage, "package.json"), "{}");
    const paths = resolveAgentUIProjectPaths(stage, { sourceRoot: "src/agent-ui" });
    const config = operatorConfigForPaths(paths);
    for (const group of groups) {
      for (const { file, bytes } of group.entries) {
        const dest = resolveProjectPath(paths.sourceRoot, projectRelativePath(sourceRoot, file), "Business preview");
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, bytes, { flag: "wx" });
      }
    }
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
    return {
      ...host, assets: [...host.assets, ...selected],
      declarations: {
        ...host.declarations,
        plugins: [...host.declarations.plugins, ...facts.declarations.plugins.filter(item => ids.includes(item.pluginId))],
        legacyOptionalInject: new Map([...(host.declarations.legacyOptionalInject ?? []), ...(facts.declarations.legacyOptionalInject ?? [])]),
        seamPaths: new Map([...host.declarations.seamPaths, ...facts.declarations.seamPaths]),
      },
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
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
      const child = [...pending].find(({ placement }) => placement.type === "plugin_slot"
        && placement.parentPluginId === pluginId && placement.slot === slot);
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
      let candidate;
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
  const alternatives = new Map<string, string[]>();
  const locations = collectAppUIPluginLocations(model);
  for (const { pluginId, placement } of sources) {
    if (placement.type === "application" || (!decisions.get(pluginId)?.reason && placement.type !== "none")) continue;
    const asset = facts.assets.find(item => item.pluginId === pluginId)!;
    const slots: string[] = [];
    for (const parent of facts.assets) {
      for (const slot of Object.keys(parent.childSlots ?? {})) {
        try {
          checkBusinessPlacement({ type: "plugin_slot", parentPluginId: parent.pluginId, slot }, asset.manifest, locations, facts.assets);
          slots.push(parent.pluginId + "." + slot);
        } catch (error) {
          if (!(error instanceof Error) || (!("code" in error) && error.message !== "BUSINESS_PLUGIN_PARENT_UNAVAILABLE")) throw error;
        }
      }
    }
    if (slots.length) alternatives.set(pluginId, slots);
  }
  return { operations, decisions, alternatives };
}

/** Preview all selected files, dependencies and activation changes before a single confirmation. */
export async function planBusinessBundleInstall(
  root: string, businessId: string, sources: BusinessPluginSource[], resources: Map<string, Uint8Array>, dependencies: BusinessDependency[],
) {
  const ids = sources.map(item => item.pluginId);
  if (!ids.length || new Set(ids).size !== ids.length || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(businessId)) {
    throw new Error("BUSINESS_PLUGIN_INVALID_MANIFEST");
  }
  const { paths, config } = await resourcePaths(root);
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
  for (const [folder, files] of shared) groups.push(planBusinessDirectory(root, path.join(paths.sourceRoot, folder), files));
  async function checkTargets() {
    for (const group of groups) {
      await assertNoSymbolicLinkTraversal(root, group.target);
      if (await pathExists(group.directory)) throw new Error("BUSINESS_PLUGIN_CONFLICT");
    }
    await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, paths.generatedPluginRegistryPath));
  }
  await checkTargets();
  const host = await collectPluginProjectFacts(root, config, paths);
  if (host.assets.some(asset => ids.includes(asset.pluginId)) || preview.locations.some(({ plugin }) => ids.includes(plugin.pluginId))) {
    throw new Error("BUSINESS_PLUGIN_CONFLICT");
  }
  const facts = await incomingFacts(groups, ids, host, paths.sourceRoot);
  const { decisions, operations, alternatives } = await planComposition(preview, sources, facts);
  const npm = await planBusinessDependencies(root, dependencies);
  async function checkPreview() {
    const current = await resourcePaths(root);
    if (current.paths.appUIModelPath !== paths.appUIModelPath || current.paths.pluginsRoot !== paths.pluginsRoot
      || await readFile(paths.appUIModelPath, "utf8") !== preview.source) throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
    await checkTargets();
  }
  return {
    items: ids.map((pluginId, i) => {
      const declaration = facts.declarations.plugins.find(item => item.pluginId === pluginId);
      return {
        pluginId, target: groups[i]!.target, slots: alternatives.get(pluginId), ...decisions.get(pluginId),
        provides: declaration?.provides ?? [], inject: declaration?.inject ?? [],
      };
    }),
    mappings, npm,
    async apply(run?: Parameters<typeof npm.apply>[0]) {
      await checkPreview();
      const resolved = await npm.apply(run);
      if (npm.changes) await checkPreview();
      await writeBusinessDirectories(root, ids, groups, async () => {
        if (operations.length) await commitPluginOperations(root, preview.source, operations);
        else await writeGeneratedPluginRegistry(root, { initializeApplications: false, validatePluginId: ids });
      });
      return resolved;
    },
  };
}
