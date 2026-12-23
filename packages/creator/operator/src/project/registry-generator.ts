import { createRequire } from "node:module";
import { formatProjectCode } from "./generated-code-format.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { SourceFile, Statement } from "typescript/unstable/ast";
import {
  isExportAssignment,
  isExportDeclaration,
  isNamedExports,
} from "typescript/unstable/ast/is";
import { API, ModifierFlags } from "typescript/unstable/sync";

import {
  collectAppUIPluginLocations,
  type AppUIModel,
} from "../framework/contracts/app-ui-model";
import { AppUICompilerError, compileAppUIModel } from "../framework/contracts/app-ui-compiler";
import {
  AppUICompositionError,
  type PluginSlotCatalog,
  type PluginCompositionCatalog,
} from "../framework/contracts/app-ui-composition";
import type { AgentUIProjectPaths } from "./agent-ui-project-paths";
import { collectPluginAssets } from "./plugin-assets";
import { analyzeDataMessageUIs } from "./data-message-ui-analyzer";
import {
  analyzePluginServiceDeclarations,
  inspectUIServiceDependenciesFromDeclarations,
  type AnalyzedDeclarations,
} from "./service-dependency-inspector";
import type {
  GeneratePluginCatalogResult,
  PluginAsset,
  PluginProjectFacts,
  ProjectIssue,
  UIOperatorConfig,
} from "./types";

/** Relative registry path within the configured source root. */
export const GENERATED_PLUGIN_REGISTRY_PATH = "plugins/registry.generated.ts";
/** Relative registry entry path within the configured source root. */
export const PLUGIN_REGISTRY_ENTRY_PATH = "plugins/index.ts";
export const PLUGIN_REGISTRY_ENTRY_SOURCE =
  "export { capabilityCatalogRevision, pluginCapabilityCatalog } from './registry.generated';\n";

/**
 * Compare registry text without treating Windows checkout line endings as edits.
 * Missing files and all differences other than CRLF remain significant.
 */
export function pluginRegistrySourceMatches(actual: string | undefined, expected: string): boolean {
  if (actual === undefined) return false;
  const normalized = actual.replaceAll("\r\n", "\n");
  const target = expected.replaceAll("\r\n", "\n");
  if (normalized === target) return true;
  // Earlier Bootstrap releases wrote this exact entry. Its exports are
  // unchanged; accepting it must not rewrite an existing project-owned file.
  return target === PLUGIN_REGISTRY_ENTRY_SOURCE && normalized === [
    "export {", "  capabilityCatalogRevision,", "  pluginCapabilityCatalog,",
    '} from "./registry.generated";', "",
  ].join("\n");
}

function statementHasDefaultModifier(statement: Statement): boolean {
  if (!("modifierFlags" in statement)) {
    return false;
  }
  return (
    typeof statement.modifierFlags === "number" &&
    (statement.modifierFlags & ModifierFlags.Default) !== 0
  );
}

function hasDefaultExport(sourceFile: SourceFile): boolean {
  return sourceFile.statements.some((statement) => {
    if (isExportAssignment(statement)) {
      return !statement.isExportEquals;
    }
    if (statementHasDefaultModifier(statement)) {
      return true;
    }
    return (
      isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      isNamedExports(statement.exportClause) &&
      statement.exportClause.elements.some(
        (element) => element.name.text === "default",
      )
    );
  });
}

function catalogRevision(
  assets: readonly PluginAsset[],
  declarationsByPluginId: ReadonlyMap<string, {
    provides: string[];
    inject: string[];
  }>,
): string {
  const catalog = assets.map((asset) => ({
    directory: asset.directory,
    manifest: asset.manifest,
    serviceContract: {
      provides: declarationsByPluginId.get(asset.pluginId)?.provides ?? [],
      inject: declarationsByPluginId.get(asset.pluginId)?.inject ?? [],
    },
  }));
  return createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
}

async function capabilityCatalogSource(
  assets: readonly PluginAsset[],
  revision: string,
  enabledPluginIds: ReadonlySet<string>,
  declarationsByPluginId: ReadonlyMap<string, {
    provides: string[];
    inject: string[];
  }>,
  legacyOptionalInject?: ReadonlyMap<string, readonly string[]>,
): Promise<string> {
  const entries = assets.flatMap((asset) => {
    const declaration = declarationsByPluginId.get(asset.pluginId);
    const optional = legacyOptionalInject?.get(asset.pluginId);
    return [
    "  {",
    // Let the formatter wrap the data by width. Pre-indenting JSON forces even
    // short nested contracts onto separate lines and inflates the registry.
    `    manifest: ${JSON.stringify(asset.manifest)},`,
    `    provides: ${JSON.stringify(declaration?.provides ?? [])},`,
    `    inject: ${JSON.stringify(declaration?.inject ?? [])},`,
    ...(optional?.length ? [`    optionalInject: ${JSON.stringify(optional)},`] : []),
    ...(enabledPluginIds.has(asset.pluginId) ? [
      "    loadDefinition: () =>",
      `      import("${asset.runtimeImport ?? `./${asset.directory}/definition`}").then(`,
      "        ({ default: definition }) => definition,",
      "      ),",
    ] : [
      "    // Legacy Runtime validates disabled definitions too; no implementation import.",
      "    loadDefinition: async function (): Promise<UIPluginDefinition> {",
      "      return {",
      "        manifest: this.manifest, provides: this.provides, inject: this.inject,",
      "        Component: excludedPluginImplementation, setup: excludedPluginImplementation,",
      ...(asset.manifest.data?.messageUI === true ? [
        `        dataMessageUIs: ${JSON.stringify(asset.dataMessageUINames ?? [])}.map(name => ({ name, render: excludedPluginImplementation })),`,
      ] : []),
      "      };",
      "    },",
    ]),
    "  },",
    ];
  });

  return formatProjectCode([
    "/**",
    " * Generated by scripts/generate-plugin-registry.ts from plugins/* capabilities.",
    " * Do not edit this file by hand.",
    " */",
    'import { createPluginCapabilityCatalog } from "@za38.03/agent-ui-runtime/ui";',
    ...(assets.some(asset => !enabledPluginIds.has(asset.pluginId)) ? [
      'import type { UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";',
      "",
      "function excludedPluginImplementation(): never {",
      '  throw new Error("PLUGIN_IMPLEMENTATION_EXCLUDED");',
      "}",
    ] : []),
    "",
    `export const capabilityCatalogRevision = "${revision}";`,
    "",
    "export const pluginCapabilityCatalog = createPluginCapabilityCatalog([",
    ...entries,
    "]);",
    "",
  ].join("\n"));
}

function addDefinitionIssue(
  issuesByPath: Map<string, ProjectIssue[]>,
  asset: PluginAsset,
  issue: ProjectIssue,
): void {
  const issues = issuesByPath.get(asset.definitionPath) ?? [];
  issues.push({ ...issue, path: asset.definitionPath });
  issuesByPath.set(asset.definitionPath, issues);
}

function issuesForSelectedPlugins(
  issues: readonly ProjectIssue[],
  selectedPluginIds: ReadonlySet<string>,
): ProjectIssue[] {
  return issues.filter(
    (issue) => issue.pluginId === undefined || selectedPluginIds.has(issue.pluginId),
  );
}

async function collectPluginDefinitionFacts(
  projectRoot: string,
  assets: readonly PluginAsset[],
): Promise<ReadonlyMap<string, readonly ProjectIssue[]>> {
  const issuesByPath = new Map<string, ProjectIssue[]>();
  const definitionPaths: Array<{
    asset: PluginAsset;
    absolutePath: string;
  }> = [];

  for (const asset of assets) {
    if (asset.ownership === "official_package") {
      try { createRequire(path.join(projectRoot, "package.json")).resolve(asset.runtimeImport!); }
      catch { addDefinitionIssue(issuesByPath, asset, { code: "OFFICIAL_PLUGIN_PACKAGE_MISSING", pluginId: asset.pluginId, message: `Install ${asset.runtimeImport} before selecting this Plugin.` }); }
      continue;
    }
    const definitionPath = path.join(projectRoot, asset.definitionPath);
    try {
      await readFile(definitionPath, "utf8");
      definitionPaths.push({ asset, absolutePath: definitionPath });
    } catch (error) {
      addDefinitionIssue(issuesByPath, asset, {
        code: "selected-plugin-definition-missing",
        message: `${asset.definitionPath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        pluginId: asset.pluginId,
      });
    }
  }

  if (definitionPaths.length === 0) return issuesByPath;

  const api = new API();
  try {
    const snapshot = api.updateSnapshot({
      openFiles: definitionPaths.map(({ absolutePath }) => absolutePath),
    });
    try {
      for (const { asset, absolutePath } of definitionPaths) {
        const project = snapshot.getDefaultProjectForFile(absolutePath);
        if (project === undefined) {
          addDefinitionIssue(issuesByPath, asset, {
            code: "selected-plugin-definition-parse",
            message: `${asset.definitionPath} could not be parsed by TypeScript.`,
            pluginId: asset.pluginId,
          });
          continue;
        }
        const sourceFile = project.program.getSourceFile(absolutePath);
        if (sourceFile === undefined) {
          addDefinitionIssue(issuesByPath, asset, {
            code: "selected-plugin-definition-parse",
            message: `${asset.definitionPath} is not part of the TypeScript project.`,
            pluginId: asset.pluginId,
          });
          continue;
        }
        if (project.program.getSyntacticDiagnostics(absolutePath).length > 0) {
          addDefinitionIssue(issuesByPath, asset, {
            code: "selected-plugin-definition-parse",
            message: `${asset.definitionPath} contains TypeScript syntax errors.`,
            pluginId: asset.pluginId,
          });
          continue;
        }
        if (!hasDefaultExport(sourceFile)) {
          addDefinitionIssue(issuesByPath, asset, {
            code: "selected-plugin-default-export-missing",
            message: `${asset.definitionPath} must default-export its UIPluginDefinition.`,
            pluginId: asset.pluginId,
          });
        }
      }
    } finally {
      snapshot.dispose();
    }
  } finally {
    api.close();
  }

  return issuesByPath;
}

export async function collectPluginProjectFacts(
  projectRoot: string,
  config: UIOperatorConfig,
  paths: AgentUIProjectPaths,
): Promise<PluginProjectFacts> {
  const inventory = await collectPluginAssets(projectRoot, paths, config);
  // Hosts without a root tsconfig still have service contracts. Analyze their
  // open files in an inferred TypeScript project instead of emitting empty ones.
  const declarations: AnalyzedDeclarations = analyzePluginServiceDeclarations(
    projectRoot, inventory.assets, path.dirname(paths.pluginsRoot),
  );
  const definitionIssuesByPath = await collectPluginDefinitionFacts(
    projectRoot,
    inventory.assets,
  );
  const dataMessageUIIssues = await analyzeDataMessageUIs(projectRoot, inventory.assets.filter(asset => asset.ownership !== "official_package"));
  return {
    assets: inventory.assets,
    inventoryIssues: inventory.errors,
    declarations,
    definitionIssuesByPath,
    dataMessageUIIssues,
  };
}

/** Composition contracts come from declarations, independently of definition source health. */
export function pluginCompositionCatalogFromFacts(
  facts: PluginProjectFacts, selectedPluginIds: readonly string[],
): PluginCompositionCatalog {
  const declarationsByPluginId = new Map(facts.declarations.plugins.map(item => [item.pluginId, item]));
  return Object.fromEntries(
    facts.assets.filter(asset => selectedPluginIds.includes(asset.pluginId) &&
      facts.assets.filter(item => item.pluginId === asset.pluginId).length === 1).map((asset) => {
      const declaration = declarationsByPluginId.get(asset.pluginId);
      return [
        asset.pluginId,
        {
          childSlots: asset.childSlots ?? {},
          ...(asset.manifest.sidebar === undefined ? {} : { sidebar: asset.manifest.sidebar }),
          ...(asset.applicationGate === undefined
            ? {}
            : { applicationGate: asset.applicationGate }),
          capabilities: asset.capabilities,
          dataMessageUI: asset.manifest.data?.messageUI === true,
          requiresRenderScope: asset.manifest.requiresRenderScope === true,
          provides: declaration?.provides ?? [],
          inject: declaration?.inject ?? [],
        },
      ] as const;
    }),
  );
}

/**
 * Pure registry/composition generation from one request-scoped project-fact
 * observation. Do not add filesystem or source-analysis work here.
 */
export async function generatePluginRegistryFromFacts(
  model: AppUIModel,
  facts: PluginProjectFacts,
  options: { validateComposition?: boolean } = {},
): Promise<GeneratePluginCatalogResult> {
  const selectedPluginIds = [
    ...new Set(
      collectAppUIPluginLocations(model).map(({ plugin }) => plugin.pluginId),
    ),
  ].sort();
  const selectedPluginIdSet = new Set(selectedPluginIds);
  const errors: ProjectIssue[] = [
    ...facts.inventoryIssues,
    ...issuesForSelectedPlugins(facts.dataMessageUIIssues, selectedPluginIdSet),
    ...issuesForSelectedPlugins(facts.declarations.issues, selectedPluginIdSet),
  ];
  const declarationsByPluginId = new Map(
    facts.declarations.plugins.map((declaration) => [declaration.pluginId, declaration]),
  );
  const capabilityCatalogRevision = catalogRevision(
    facts.assets,
    declarationsByPluginId,
  );
  const assetsById = new Map<string, PluginAsset[]>();

  for (const asset of facts.assets) {
    const matches = assetsById.get(asset.pluginId) ?? [];
    matches.push(asset);
    assetsById.set(asset.pluginId, matches);
  }

  const resolvedAssets: PluginAsset[] = [];
  const slotCatalogEntries: Array<readonly [string, NonNullable<PluginAsset["childSlots"]>]> = [];
  for (const pluginId of selectedPluginIds) {
    const matches = assetsById.get(pluginId) ?? [];
    if (matches.length === 1) {
      slotCatalogEntries.push([
        pluginId,
        matches[0]?.childSlots ?? {},
      ]);
    }
  }
  const slotCatalog: PluginSlotCatalog = Object.fromEntries(
    slotCatalogEntries,
  );
  for (const pluginId of selectedPluginIds) {
    const matches = assetsById.get(pluginId) ?? [];
    if (matches.length === 0) {
      errors.push({
        code: "selected-plugin-asset-missing",
        message: `AppUIModel selects UI plugin "${pluginId}", but no matching plugins/*/manifest.json exists.`,
      });
      continue;
    }
    if (matches.length > 1) {
      continue;
    }

    const asset = matches[0];
    if (asset === undefined) {
      continue;
    }
    const definitionIssues = facts.definitionIssuesByPath.get(asset.definitionPath) ?? [];
    if (definitionIssues.length > 0) {
      errors.push(...definitionIssues);
      continue;
    }

    resolvedAssets.push(asset);
  }

  const resolvedById = new Map(resolvedAssets.map((asset) => [asset.pluginId, asset]));
  const registeredNames = new Map<string, { pluginId: string; instanceId: string }>();
  for (const { plugin: instance } of collectAppUIPluginLocations(model)
    .filter(({ plugin }) => plugin.enabled)
    .sort((a, b) => a.plugin.id.localeCompare(b.plugin.id))) {
    const asset = resolvedById.get(instance.pluginId);
    if (asset?.manifest.data?.messageUI !== true) continue;
    for (const name of asset.dataMessageUINames ?? []) {
      const conflict = registeredNames.get(name);
      if (conflict !== undefined) {
        errors.push({
          code: "DATA_MESSAGE_UI_NAME_CONFLICT",
          pluginId: instance.pluginId,
          message: `Data Message UI name "${name}" in plugin "${instance.pluginId}" instance "${instance.id}" conflicts with plugin "${conflict.pluginId}" instance "${conflict.instanceId}".`,
        });
      } else {
        registeredNames.set(name, { pluginId: instance.pluginId, instanceId: instance.id });
      }
    }
  }

  const compositionCatalog = pluginCompositionCatalogFromFacts(facts, selectedPluginIds);

  try {
    if (options.validateComposition !== false) compileAppUIModel(model, compositionCatalog);
  } catch (error) {
    if (error instanceof AppUICompositionError || error instanceof AppUICompilerError) {
      errors.push(...error.issues);
    } else {
      throw error;
    }
  }

  return {
    sourceDiagnostics: [...facts.inventoryIssues, ...facts.dataMessageUIIssues, ...facts.declarations.issues, ...[...facts.definitionIssuesByPath.values()].flat()],
    capabilityCatalog: {
      source: await capabilityCatalogSource(
        resolvedAssets,
        capabilityCatalogRevision,
        new Set(collectAppUIPluginLocations(model).filter(({ plugin }) => plugin.enabled).map(({ plugin }) => plugin.pluginId)),
        declarationsByPluginId,
        facts.declarations.legacyOptionalInject,
      ),
      revision: capabilityCatalogRevision,
      pluginIds: resolvedAssets.map((asset) => asset.pluginId),
    },
    activeComposition: {
      selectedPluginIds,
      resolvedPluginIds: resolvedAssets.map((asset) => asset.pluginId),
      headlessPluginIds: resolvedAssets
        .filter((asset) => asset.capabilities.includes("headless"))
        .map((asset) => asset.pluginId),
      slotCatalog,
      compositionCatalog,
    },
    assets: facts.assets,
    serviceDependencies: inspectUIServiceDependenciesFromDeclarations(
      model,
      facts.assets,
      facts.declarations,
    ),
    errors,
  };
}

export async function generatePluginRegistry(
  projectRoot: string,
  model: AppUIModel,
  options: { readonly config: UIOperatorConfig; readonly paths: AgentUIProjectPaths },
): Promise<GeneratePluginCatalogResult> {
  const facts = await collectPluginProjectFacts(projectRoot, options.config, options.paths);
  return generatePluginRegistryFromFacts(model, facts);
}
