import { officialPackagePlugin } from "../source-catalog/index.js";
import { existsSync, realpathSync, readdirSync } from "node:fs";
import path from "node:path";
import { AGENT_UI_THEME_SERVICE } from "@za38.03/agent-ui-runtime/ui/services/agent-ui-theme";
import { AGENT_UI_LOCALE_SERVICE } from "@za38.03/agent-ui-runtime/ui/services/agent-ui-locale";
import { RUNTIME_PROVIDED_SERVICES } from '@za38.03/agent-ui-runtime/contracts';

import {
  collectAppUIPluginLocations,
  type AppUIModel,
  type AppUIPluginLocation,
} from "../framework/contracts/app-ui-model";
import type { Node, ObjectLiteralExpression } from "typescript/unstable/ast";
import {
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteralLikeNode,
} from "typescript/unstable/ast/is";
import { API, SymbolFlags, type Project } from "typescript/unstable/sync";

import type {
  InspectedServicePlugin,
  PluginAsset,
  PluginServiceDeclaration,
  ProjectIssue,
  UIServiceDependencyInspection,
} from "./types";

type ServiceProperty = "provides" | "inject";

// Runtime owns these public contracts. Project providers and consumers import
// the npm seams directly; they do not need a duplicate services/** declaration.
const runtimeServiceContracts = new Set<string>([AGENT_UI_THEME_SERVICE, AGENT_UI_LOCALE_SERVICE, ...RUNTIME_PROVIDED_SERVICES]);

export interface AnalyzedDeclarations {
  /** Legacy registry metadata only. Excluded from activation and contract comparisons. */
  legacyOptionalInject?: Map<string, string[]>;
  plugins: PluginServiceDeclaration[];
  issues: ProjectIssue[];
  seamPaths: Map<string, Set<string>>;
}

interface ServiceActivationCandidate {
  instanceId: string;
  pluginId: string;
  provides: readonly string[];
  inject: readonly string[];
}

interface HardServiceActivationResolution {
  resolvedInstanceIds: ReadonlySet<string>;
  missingRequiredServicesByInstance: ReadonlyMap<string, readonly string[]>;
}

function projectPath(projectRoot: string, filePath: string): string {
  return path
    .relative(realpathSync.native(projectRoot), realpathSync.native(filePath))
    .split(path.sep)
    .join("/");
}

function propertyName(node: Node | undefined): string | undefined {
  return node !== undefined && (isIdentifier(node) || isStringLiteralLikeNode(node))
    ? node.text
    : undefined;
}

function findPluginDefinition(
  sourceFile: Node,
): ObjectLiteralExpression | undefined {
  let match: ObjectLiteralExpression | undefined;
  const visit = (node: Node): void => {
    if (match !== undefined) return;
    if (isObjectLiteralExpression(node)) {
      const names = new Set(
        node.properties.map((property) =>
          "name" in property ? propertyName(property.name) : undefined,
        ),
      );
      if (names.has("manifest") && names.has("Component")) {
        match = node;
        return;
      }
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  return match;
}

function recordServiceSeam(
  projectRoot: string,
  managedSourceRoot: string,
  project: Project,
  node: Node,
  serviceName: string,
  seamPaths: Map<string, Set<string>>,
): void {
  const symbol = project.checker.getSymbolAtLocation(node);
  if (symbol === undefined) return;
  const resolved = (symbol.flags & SymbolFlags.Alias) === 0
    ? symbol
    : project.checker.getAliasedSymbol(symbol);
  const paths = seamPaths.get(serviceName) ?? new Set<string>();
  for (const declaration of resolved.declarations) {
    if (projectPath(managedSourceRoot, declaration.path).startsWith("services/")) {
      paths.add(projectPath(projectRoot, declaration.path));
    }
  }
  if (paths.size > 0) seamPaths.set(serviceName, paths);
}

function parseServiceProperty(
  projectRoot: string,
  managedSourceRoot: string,
  project: Project,
  definition: ObjectLiteralExpression,
  pluginId: string,
  property: ServiceProperty | "optionalInject",
  seamPaths: Map<string, Set<string>>,
  issues: ProjectIssue[],
): string[] {
  const member = definition.properties.find(
    (candidate) =>
      "name" in candidate && propertyName(candidate.name) === property,
  );
  if (member === undefined) return [];
  if (!isPropertyAssignment(member) || !isArrayLiteralExpression(member.initializer)) {
    issues.push({
      code: "plugin-service-declaration-unresolved",
      message: `UI plugin "${pluginId}" has a ${property} declaration that TypeScript static analysis cannot resolve.`,
      pluginId,
      property,
    });
    return [];
  }

  const names: string[] = [];
  for (const element of member.initializer.elements) {
    const type = project.checker.getTypeAtLocation(element);
    if (type === undefined || !type.isStringLiteralType()) {
      issues.push({
        code: "plugin-service-declaration-unresolved",
        message: `UI plugin "${pluginId}" has a ${property} entry that TypeScript static analysis cannot resolve to a Service Name literal.`,
        pluginId,
        property,
      });
      return [];
    }
    names.push(type.value);
    recordServiceSeam(projectRoot, managedSourceRoot, project, element, type.value, seamPaths);
  }
  return names;
}

/** One observation per request. Only the caller that opens it owns its lifetime. */
export function openPluginAnalysis(
  projectRoot: string,
  assets: readonly PluginAsset[],
  managedSourceRoot: string,
) {
  const officialAssets = assets.filter(asset => asset.ownership === "official_package");
  const localAssets = assets.filter(asset => asset.ownership !== "official_package");
  const definitionPaths = localAssets.map((asset) =>
    path.join(projectRoot, asset.definitionPath),
  );
  const sharedServiceFiles: string[] = [];
  function collectSharedServiceFiles(directory: string): void {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) collectSharedServiceFiles(file);
      else if (entry.isFile() && /\.[cm]?tsx?$/u.test(entry.name)) sharedServiceFiles.push(file);
    }
  }
  collectSharedServiceFiles(path.join(managedSourceRoot, "services"));
  const configFilePath = path.join(projectRoot, "tsconfig.json");
  const api = new API();
  try {
    // Hosts without a root tsconfig still have contracts in the inferred project.
    const snapshot = api.updateSnapshot({
      openProjects: existsSync(configFilePath) ? [configFilePath] : [],
      openFiles: [...definitionPaths, ...sharedServiceFiles],
    });
    return {
      projectRoot, managedSourceRoot, officialAssets, localAssets, sharedServiceFiles, snapshot,
      close() {
        try { snapshot.dispose(); } finally { api.close(); }
      },
    };
  } catch (error) {
    api.close();
    throw error;
  }
}

export function analyzePluginServiceDeclarations(
  projectRoot: string,
  assets: readonly PluginAsset[],
  managedSourceRoot: string = projectRoot,
): AnalyzedDeclarations {
  const analysis = openPluginAnalysis(projectRoot, assets, managedSourceRoot);
  try {
    return readPluginServiceDeclarations(analysis);
  } finally {
    analysis.close();
  }
}

export function readPluginServiceDeclarations({
  projectRoot, managedSourceRoot, officialAssets, localAssets, sharedServiceFiles, snapshot,
}: ReturnType<typeof openPluginAnalysis>): AnalyzedDeclarations {
  const plugins: PluginServiceDeclaration[] = officialAssets.map(asset => {
    const { provides, inject } = officialPackagePlugin(asset.pluginId)!.services;
    return { pluginId: asset.pluginId, provides, inject, optionalInject: [] };
  });
  const issues: ProjectIssue[] = [];
  const seamPaths = new Map<string, Set<string>>();
  const legacyOptionalInject = new Map<string, string[]>();

  // Both thin applications and npm definitions may expose their canonical
  // contracts through services/** re-exports rather than local declarations.
  for (const file of sharedServiceFiles) {
    const project = snapshot.getDefaultProjectForFile(file);
    const source = project?.program.getSourceFile(file);
    if (!project || !source) continue;
    const module = project.checker.getSymbolAtLocation(source);
    if (!module) continue;
    for (const exported of project.checker.getExportsOfModule(module)) {
      const type = project.checker.getTypeOfSymbol(exported);
      if (!type?.isStringLiteralType()) continue;
      const paths = seamPaths.get(type.value) ?? new Set<string>();
      paths.add(projectPath(projectRoot, file));
      seamPaths.set(type.value, paths);
    }
  }
  localAssets.forEach((asset) => {
    const definitionPath = path.join(projectRoot, asset.definitionPath);
    const project = snapshot.getDefaultProjectForFile(definitionPath);
    const sourceFile = project?.program.getSourceFile(definitionPath);
    if (project === undefined || sourceFile === undefined) {
      issues.push({
        code: "plugin-service-definition-unresolved",
        message: `${asset.definitionPath} is not part of the TypeScript project.`,
        pluginId: asset.pluginId,
      });
      return;
    }
    if (project.program.getSyntacticDiagnostics(definitionPath).length > 0) {
      issues.push({
        code: "plugin-service-definition-unresolved",
        message: `${asset.definitionPath} contains TypeScript syntax errors.`,
        pluginId: asset.pluginId,
      });
      return;
    }
    const definition = findPluginDefinition(sourceFile);
    if (definition === undefined) {
      issues.push({
        code: "plugin-service-definition-unresolved",
        message: `${asset.definitionPath} does not contain a statically analyzable UIPluginDefinition.`,
        pluginId: asset.pluginId,
      });
      return;
    }
    const provides = parseServiceProperty(
        projectRoot,
        managedSourceRoot,
        project,
        definition,
        asset.pluginId,
        "provides",
        seamPaths,
        issues,
      );
    const inject = parseServiceProperty(
        projectRoot,
        managedSourceRoot,
        project,
        definition,
        asset.pluginId,
        "inject",
        seamPaths,
        issues,
      );
    const pairs: Array<readonly [ServiceProperty, string[], ServiceProperty, string[]]> = [
      ["provides", provides, "inject", inject],
    ];
    for (const [leftName, left, rightName, right] of pairs) {
      const overlap = left.find((name) => right.includes(name));
      if (overlap !== undefined) {
        issues.push({
          code: "plugin-service-declaration-overlap",
          message: `UI plugin "${asset.pluginId}" cannot both ${leftName === "provides" ? "provide" : leftName} and ${rightName} "${overlap}".`,
          pluginId: asset.pluginId,
          service: overlap,
        });
      }
    }
    const optional = parseServiceProperty(projectRoot, managedSourceRoot, project, definition,
      asset.pluginId, "optionalInject", new Map(), []);
    if (optional.length) legacyOptionalInject.set(asset.pluginId, optional);
    plugins.push({ pluginId: asset.pluginId, provides, inject, optionalInject: [] });
  });

  plugins.sort((left, right) => left.pluginId.localeCompare(right.pluginId));
  return { plugins, issues, seamPaths, legacyOptionalInject };
}

function isActiveCandidate(
  location: AppUIPluginLocation,
  asset: PluginAsset,
): boolean {
  return (
    location.plugin.enabled &&
    (location.target.type !== "application" ||
      asset.capabilities.includes("headless") ||
      asset.applicationGate !== undefined)
  );
}

export function resolveHardServiceActivation(
  candidates: readonly ServiceActivationCandidate[],
): HardServiceActivationResolution {
  const resolvedInstanceIds = new Set<string>();
  const availableServices = new Set<string>(RUNTIME_PROVIDED_SERVICES);
  let progressed = true;

  while (progressed) {
    progressed = false;
    for (const candidate of candidates) {
      if (
        resolvedInstanceIds.has(candidate.instanceId) ||
        !candidate.inject.every((service) => availableServices.has(service))
      ) {
        continue;
      }
      resolvedInstanceIds.add(candidate.instanceId);
      candidate.provides.forEach((service) => availableServices.add(service));
      progressed = true;
    }
  }

  const missingRequiredServicesByInstance = new Map<string, readonly string[]>();
  for (const candidate of candidates) {
    if (resolvedInstanceIds.has(candidate.instanceId)) continue;
    missingRequiredServicesByInstance.set(
      candidate.instanceId,
      candidate.inject.filter((service) => !availableServices.has(service)),
    );
  }
  return { resolvedInstanceIds, missingRequiredServicesByInstance };
}

function pluginState(
  declaration: PluginServiceDeclaration,
  model: AppUIModel,
  asset: PluginAsset,
  resolution: HardServiceActivationResolution,
): InspectedServicePlugin {
  const instances = collectAppUIPluginLocations(model)
    .filter(({ plugin }) => plugin.pluginId === declaration.pluginId)
    .sort((left, right) => left.plugin.id.localeCompare(right.plugin.id))
    .map((location) => {
      const instance = location.plugin;
      const activeCandidate = isActiveCandidate(location, asset);
      return {
        instanceId: instance.id,
        enabled: instance.enabled,
        activeCandidate,
        resolved:
          activeCandidate && resolution.resolvedInstanceIds.has(instance.id),
        missingRequiredServices: activeCandidate
          ? [...(resolution.missingRequiredServicesByInstance.get(instance.id) ?? [])]
          : [],
      };
    });
  return {
    pluginId: declaration.pluginId,
    selected: instances.length > 0,
    instances,
  };
}

function hasActiveCandidate(plugin: InspectedServicePlugin): boolean {
  return plugin.instances.some((instance) => instance.activeCandidate);
}

export function inspectUIServiceDependenciesFromDeclarations(
  model: AppUIModel,
  assets: readonly PluginAsset[],
  declarations: AnalyzedDeclarations,
): UIServiceDependencyInspection {
  const assetsByPluginId = new Map(
    assets.map((asset) => [asset.pluginId, asset]),
  );
  const activationCandidates = declarations.plugins.flatMap((declaration) => {
    const asset = assetsByPluginId.get(declaration.pluginId);
    if (asset === undefined) return [];
    return collectAppUIPluginLocations(model)
      .filter(
        (location) =>
          location.plugin.pluginId === declaration.pluginId &&
          isActiveCandidate(location, asset),
      )
      .map(({ plugin }) => ({
        instanceId: plugin.id,
        pluginId: declaration.pluginId,
        provides: declaration.provides,
        inject: declaration.inject,
      }));
  });
  const activation = resolveHardServiceActivation(activationCandidates);
  const serviceNames = new Set<string>();
  for (const plugin of declarations.plugins) {
    plugin.provides.forEach((name) => serviceNames.add(name));
    plugin.inject.forEach((name) => serviceNames.add(name));
  }
  const issues = [...declarations.issues];
  const services = [...serviceNames].sort().map((name) => {
    const participants = (
      property: ServiceProperty,
    ): InspectedServicePlugin[] => declarations.plugins
      .filter((plugin) => plugin[property].includes(name))
      .flatMap((plugin) => {
        const asset = assetsByPluginId.get(plugin.pluginId);
        return asset === undefined
          ? []
          : [pluginState(plugin, model, asset, activation)];
      });
    const providers = participants("provides");
    const requiredConsumers = participants("inject");
    const optionalConsumers: InspectedServicePlugin[] = [];
    const activeProviderInstances = providers.flatMap((provider) =>
      provider.instances
        .filter((instance) => instance.activeCandidate)
        .map((instance) => instance.instanceId),
    );
    const resolvedProviderInstances = providers.flatMap((provider) =>
      provider.instances
        .filter((instance) => instance.resolved)
        .map((instance) => instance.instanceId),
    );
    const hasActiveRequiredConsumer = requiredConsumers.some(hasActiveCandidate);
    const hasActiveOptionalConsumer = optionalConsumers.some(hasActiveCandidate);
    let status: UIServiceDependencyInspection["services"][number]["status"] =
      resolvedProviderInstances.length === 1 ? "available" : "inactive";
    if (RUNTIME_PROVIDED_SERVICES.includes(name) && providers.length === 0) {
      status = 'available';
    } else if (resolvedProviderInstances.length > 1 || (RUNTIME_PROVIDED_SERVICES.includes(name) && providers.length > 0)) {
      status = "provider-collision";
      issues.push({
        code: "service-provider-collision",
        message: `Service "${name}" has multiple resolved Provider candidates: ${resolvedProviderInstances.join(", ")}.`,
        service: name,
        providerInstances: resolvedProviderInstances,
      });
    } else if (
      resolvedProviderInstances.length === 0 &&
      activeProviderInstances.length > 0
    ) {
      status = "dependency-blocked";
      const missingRequiredServices = providers.flatMap((provider) =>
        provider.instances
          .filter(
            (instance) => instance.activeCandidate && !instance.resolved,
          )
          .flatMap((instance) => instance.missingRequiredServices),
      );
      const uniqueMissingRequiredServices = [
        ...new Set(missingRequiredServices),
      ].sort();
      issues.push({
        code: "service-provider-dependency-blocked",
        message: `Service "${name}" has active Provider candidates blocked by required Services: ${uniqueMissingRequiredServices.join(", ")}.`,
        service: name,
        providerInstances: activeProviderInstances,
        missingRequiredServices: uniqueMissingRequiredServices,
      });
    } else if (activeProviderInstances.length === 0 && hasActiveRequiredConsumer) {
      status = "required-missing";
      issues.push({
        code: "required-service-missing",
        message: `Required Service "${name}" has no active Provider candidate.`,
        service: name,
      });
    } else if (activeProviderInstances.length === 0 && hasActiveOptionalConsumer) {
      status = "optional-unavailable";
    }

    // Catalog-only npm references have no local application or shared contract yet.
    // Require seams for project participants, including selected or disabled instances.
    const hasProjectParticipant = (plugin: InspectedServicePlugin): boolean => {
      const asset = assetsByPluginId.get(plugin.pluginId);
      return plugin.instances.length > 0 || asset?.application !== undefined || asset?.ownership !== "official_package";
    };
    const crossPlugin = providers.filter(hasProjectParticipant).some((provider) =>
      [...requiredConsumers, ...optionalConsumers].filter(hasProjectParticipant).some(
        (consumer) => consumer.pluginId !== provider.pluginId,
      ),
    );
    if (crossPlugin && !runtimeServiceContracts.has(name) && (declarations.seamPaths.get(name)?.size ?? 0) === 0) {
      issues.push({
        code: "shared-service-seam-location",
        message: `Shared Service "${name}" must declare its stable Service Name and types under services/**.`,
        service: name,
      });
    }

    return {
      name,
      contractPaths: [...(declarations.seamPaths.get(name) ?? [])].sort(),
      status,
      providers,
      requiredConsumers,
      optionalConsumers,
    };
  });

  return {
    services,
    plugins: declarations.plugins,
    issues,
  };
}

export function inspectUIServiceDependencies(
  projectRoot: string,
  model: AppUIModel,
  assets: readonly PluginAsset[],
  managedSourceRoot: string = projectRoot,
  declarations: AnalyzedDeclarations = analyzePluginServiceDeclarations(
    projectRoot,
    assets,
    managedSourceRoot,
  ),
): UIServiceDependencyInspection {
  return inspectUIServiceDependenciesFromDeclarations(
    model,
    assets,
    declarations,
  );
}

export interface OrphanedServiceProvider {
  providerInstanceId: string;
  providerPluginId: string;
  services: string[];
}

/** Pure analysis only. Consider infrastructure affected by this removal, never all orphans.
 * Every remaining composition instance counts as a consumer, including disabled or
 * dependency-blocked instances, so cleanup cannot break a later reactivation.
 */
export function findOrphanedServiceProvidersAfterRemoval(
  model: AppUIModel,
  assets: readonly PluginAsset[],
  declarations: AnalyzedDeclarations,
  removedInstanceIds: ReadonlySet<string>,
): OrphanedServiceProvider[] {
  if (removedInstanceIds.size === 0 || declarations.issues.length > 0) return [];
  const locations = collectAppUIPluginLocations(model);
  const byId = new Map(declarations.plugins.map((entry) => [entry.pluginId, entry]));
  // Unknown declarations or assets must never be interpreted as no consumers.
  const assetsById = new Map(assets.map((asset) => [asset.pluginId, asset]));
  if (locations.some(({ plugin }) => !byId.has(plugin.pluginId) || !assetsById.has(plugin.pluginId))) return [];
  const affectedServices = new Set(locations
    .filter(({ plugin }) => removedInstanceIds.has(plugin.id))
    .flatMap(({ plugin }) => {
      const entry = byId.get(plugin.pluginId)!;
      return entry.inject;
    }));
  const remaining = locations.filter(({ plugin }) => !removedInstanceIds.has(plugin.id));
  return remaining.flatMap(({ plugin, target }) => {
    const asset = assetsById.get(plugin.pluginId)!;
    const entry = byId.get(plugin.pluginId)!;
    if (target.type !== "application" || asset.authoring?.cleanup?.removeWhenUnused !== true ||
        !asset.capabilities.includes("headless") ||
        asset.capabilities.some((capability) => !["headless", "plugin-service-provider"].includes(capability)) ||
        asset.applicationGate !== undefined || asset.manifest.data !== undefined ||
        asset.manifest.requiresRenderScope === true ||
        Object.keys(asset.childSlots ?? {}).length > 0 || Object.keys(plugin.slots ?? {}).length > 0 ||
        entry.provides.length === 0 || !entry.provides.some((service) => affectedServices.has(service))) return [];
    const hasConsumer = remaining.some(({ plugin: consumer }) => {
      const consumerEntry = byId.get(consumer.pluginId)!;
      return entry.provides.some((service) => consumerEntry.inject.includes(service));
    });
    return hasConsumer ? [] : [{
      providerInstanceId: plugin.id,
      providerPluginId: plugin.pluginId,
      services: [...entry.provides].sort(),
    }];
  }).sort((left, right) => left.providerInstanceId.localeCompare(right.providerInstanceId));
}
