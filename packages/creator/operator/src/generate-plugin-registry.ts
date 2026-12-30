import { officialPackagePlugin } from "./source-catalog/index";
import { readPackageIdentity } from "./updates/package-identity";
import { ensurePluginApplication } from "./project/plugin-application";
import { collectAppUIPluginLocations } from "./framework/contracts/app-ui-model";
import { randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseAppUIModelJson } from "./framework/contracts/app-ui-model";
import { readAgentUIProjectConfig } from "./project/project-mode";
import type { AgentUIProjectConfig } from "./framework/contracts/agent-ui-project";
import { resolveAgentUIProjectPaths, operatorConfigForPaths, projectRelativePath } from "./project/agent-ui-project-paths";
import { assertCreatorCommitAllowed } from "./project/creator-cancel-marker";
import {
  collectPluginProjectFacts, generatePluginRegistryFromFacts,
  pluginRegistrySourceMatches,
} from "./project/registry-generator";

const defaultProjectRoot = process.cwd();

async function readOptional(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function writeGeneratedPluginRegistry(
  projectRoot: string,
  options: {
    projectConfigOverride?: AgentUIProjectConfig;
    cancelMarker?: string | undefined;
    initializeApplications?: boolean;
    beforeRegistryWrite?: ((file: string, after: string) => Promise<void>) | undefined;
    validatePluginId?: string | readonly string[];
    onCreatedPaths?: ((paths: readonly string[]) => void) | undefined;
  } = {},
): Promise<{
  changed: boolean;
  path: string;
  pluginIds: string[];
}> {
  const projectConfig = options.projectConfigOverride ?? (await readAgentUIProjectConfig(projectRoot)).config;
  const paths = resolveAgentUIProjectPaths(projectRoot, projectConfig);
  const model = parseAppUIModelJson(
    await readFile(paths.appUIModelPath, "utf8"),
  );
  const initialized = new Set<string>();
  if (options.initializeApplications !== false) {
    for (const id of new Set(collectAppUIPluginLocations(model).map(location => location.plugin.pluginId))) {
      const application = await ensurePluginApplication(projectRoot, id, {paths,config:operatorConfigForPaths(paths),mode:projectConfig.mode},
        options.projectConfigOverride?.mode ? { initialConfig: { ...options.projectConfigOverride, mode: options.projectConfigOverride.mode } } : {});
      if (application.createdPaths.length > 0) {
        if (application.createdPaths.some(file => file.endsWith("/definition.ts"))) initialized.add(id);
        options.onCreatedPaths?.(application.createdPaths);
      }
    }
  }
  const facts = await collectPluginProjectFacts(projectRoot, operatorConfigForPaths(paths), paths);
  // Before the first install, TypeScript cannot resolve service constants imported
  // from Runtime. Only bootstrap definitions just created from our own catalog qualify.
  if (
    options.projectConfigOverride &&
    initialized.size &&
    (!await readPackageIdentity(projectRoot, "@za38.03/agent-ui-plugins") ||
      !await readPackageIdentity(projectRoot, "@za38.03/agent-ui-runtime"))
  ) {
    for (const declaration of facts.declarations.plugins) {
      if (!initialized.has(declaration.pluginId)) continue;
      const services = officialPackagePlugin(declaration.pluginId)?.services;
      if (!services) continue;
      declaration.provides = [...services.provides];
      declaration.inject = [...services.inject];
    }
  }
  const generation = await generatePluginRegistryFromFacts(model, facts);

  // Newly registered plugins have no selected instance, so also check their source diagnostics.
  const ids = options.validatePluginId;
  for (const id of typeof ids === "string" ? [ids] : ids ?? []) {
    const issues = generation.sourceDiagnostics.filter(issue => issue.pluginId === id);
    if (issues.length || generation.assets.filter(asset => asset.pluginId === id).length !== 1) {
      throw new Error("BUSINESS_PLUGIN_INVALID_SOURCE", { cause: issues });
    }
  }
  const registryPath = paths.generatedPluginRegistryPath;
  const relativePath = projectRelativePath(projectRoot, registryPath);
  const currentSource = await readOptional(registryPath);
  if (options.projectConfigOverride !== undefined && currentSource !== undefined) {
    throw new Error(`Refusing to overwrite existing generated Plugin Registry: ${relativePath}`);
  }
  if (pluginRegistrySourceMatches(currentSource, generation.capabilityCatalog.source)) {
    return {
      changed: false,
      path: relativePath,
      pluginIds: generation.capabilityCatalog.pluginIds,
    };
  }

  if (options.projectConfigOverride !== undefined) {
    await assertCreatorCommitAllowed(projectRoot, options.cancelMarker);
    await writeFile(registryPath, generation.capabilityCatalog.source, { flag: "wx" });
    return {
      changed: true,
      path: relativePath,
      pluginIds: generation.capabilityCatalog.pluginIds,
    };
  }

  const temporaryPath = `${registryPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      temporaryPath,
      generation.capabilityCatalog.source,
      "utf8",
    );
    await assertCreatorCommitAllowed(projectRoot, options.cancelMarker);
    await options.beforeRegistryWrite?.(relativePath, generation.capabilityCatalog.source);
    await rename(temporaryPath, registryPath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }

  return {
    changed: true,
    path: relativePath,
    pluginIds: generation.capabilityCatalog.pluginIds,
  };
}

async function main(): Promise<void> {
  console.log(
    JSON.stringify(await writeGeneratedPluginRegistry(defaultProjectRoot), null, 2),
  );
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
