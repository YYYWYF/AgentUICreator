import { isPluginApplication, switchApplicationImport, readApplicationPackageManifest } from "./plugin-application";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { resourcePaths } from "./optional-resource-paths";
import { PLUGIN_OWNERSHIP_FILE, pluginSourceTakeoverRestriction, readPluginSourceOwnership } from "./plugin-source-ownership";
import { AgentUISourceError, assertNoSymbolicLinkTraversal, assertSafeProjectRelativePath } from "./source-registry/path-policy";
import { readAgentUISourceLock, serializeAgentUISourceLock } from "./source-registry/lock";
import { commitAgentUISourceTransaction, recoverPendingAgentUISourceTransaction } from "./source-registry/transaction";
import { parseAppUIModelJson, collectAppUIPluginLocations } from "../framework/contracts/app-ui-model";
import { generatePluginRegistry } from "./registry-generator";
import { assertCreatorCommitAllowed, creatorCancelMarkerSchemaPattern } from "./creator-cancel-marker";
import { isCreatorMetadataPath } from "./creator-metadata-path";
import { projectRelativePath } from "./agent-ui-project-paths";
import { runResourcePackageCommand, type ResourcePackageRunner } from "./ensure-resource-packages";
import { inspectPluginSourceDependencies, installPluginSourceDependencies } from "./plugin-source-dependencies";
import { readCurrentPluginSource } from "./current-plugin-source";
import ts from "typescript-ui-audit";

const pluginId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/u);
export const planPluginSourceInputSchema = z.strictObject({ pluginId });
export const takeoverPluginSourceInputSchema = z.strictObject({ pluginId, planHash: z.string().regex(/^[a-f0-9]{64}$/u), cancelMarker: z.string().regex(creatorCancelMarkerSchemaPattern).optional() });
const fileSchema = z.strictObject({ target: z.string(), path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/u), origin: z.string() });
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const fail = (code: string, message: string): never => { throw new AgentUISourceError(code, message); };

/** Hash all relevant local state, including derived source and install lockfiles.
 * No logical manifest path is constructed using platform-dependent separators. */
async function stateHash(root: string, includeDependencies = true) {
  const { paths } = await resourcePaths(root);
  const hash = createHash("sha256");
  async function walk(directory: string): Promise<void> {
    for (const entry of (await readdir(directory, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; })).sort((a,b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) fail("PLUGIN_SOURCE_SYMLINK", "Managed source cannot contain symbolic links.");
      if (entry.isDirectory()) await walk(absolute);
      else hash.update(path.relative(root, absolute).split(path.sep).join("/") + "\0").update(await readFile(absolute));
    }
  }
  await walk(paths.sourceRoot);
  const dependencyFiles: string[] = [];
  for (let directory = path.resolve(root); ; directory = path.dirname(directory)) {
    const names = [".npmrc", "pnpm-workspace.yaml", ...(includeDependencies ? ["package.json", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb", "npm-shrinkwrap.json"] : directory !== path.resolve(root) ? ["package.json"] : [])];
    dependencyFiles.push(...names.map(name => path.join(directory, name)));
    if (directory === path.dirname(directory)) break;
  }
  for (const file of [path.join(paths.metadataRoot, "project.json"), path.join(paths.metadataRoot, PLUGIN_OWNERSHIP_FILE), paths.sourceLockPath, ...dependencyFiles]) {
    const bytes = await readFile(file).catch(error => { if (error.code === "ENOENT") return undefined; throw error; });
    hash.update(path.relative(root,file).split(path.sep).join("/") + "\0").update(bytes ?? "<missing>");
  }
  return hash.digest("hex");
}

async function prepare(root: string, id: string, sync = false, rewriteImport = switchApplicationImport) {
  planPluginSourceInputSchema.parse({ pluginId: id });
  const restriction = pluginSourceTakeoverRestriction(id);
  if (!sync && restriction) fail("PLUGIN_SOURCE_UNAVAILABLE", restriction);
  const context = await resourcePaths(root);
  const { paths } = context;
  const ownership = await readPluginSourceOwnership(paths.metadataRoot);
  const application = await isPluginApplication(path.join(paths.pluginsRoot, id), id);
  const target = `plugins/${id}${application ? "/source" : ""}`;
  await assertNoSymbolicLinkTraversal(paths.sourceRoot, target);
  if (sync && (!application || ownership.plugins[id]?.implementationRoot !== "source")) fail("PLUGIN_SOURCE_SYNC_UNAVAILABLE", "Source sync requires an isolated implementation subtree.");
  const targetExists = !sync && await lstat(path.join(paths.sourceRoot, ...target.split("/"))).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return false; throw error; });
  // Resolve from the target project, never from Operator's own dependency tree.
  const require = createRequire(path.join(root, "package.json"));
  const catalogPath = require.resolve("@za38.03/agent-ui-plugins/catalog.json");
  const installedRoot = path.dirname(catalogPath);
  const catalogBytes = await readFile(catalogPath);
  const catalog = JSON.parse(catalogBytes.toString("utf8"));
  const pkg = JSON.parse(await readFile(path.join(installedRoot, "../package.json"), "utf8"));
  if (catalog.schemaVersion !== 1 || pkg.name !== "@za38.03/agent-ui-plugins" || catalog.package?.name !== pkg.name || catalog.package?.version !== pkg.version) fail("PLUGIN_SOURCE_PACKAGE_MISMATCH", "Installed package and source catalog identities differ.");
  const plugin = catalog.plugins.find((entry: {id: string}) => entry.id === id);
  if (!plugin?.takeover || plugin.takeover.schemaVersion !== 1) fail("PLUGIN_SOURCE_UNAVAILABLE", "Installed Plugin has no supported complete takeover snapshot.");
  if (application && !sync) await readApplicationPackageManifest(root, id);
  const applicationContractHash = application ? digest(JSON.stringify([
    plugin.application?.component ?? null, plugin.application?.scopeKind ?? null,
    plugin.application?.registration?.kind ?? null, plugin.application?.registration?.name ?? null,
    plugin.application?.runtimeContext === true,
    ...(plugin.application?.hostApplication ? ["host-application-v1", plugin.application.services] : []),
    ...(plugin.application?.hostBindings?.length || plugin.application?.railAction ? [plugin.application.hostBindings ?? [], plugin.application.railAction ?? null] : []),
  ])) : undefined;
  const dependencies = await inspectPluginSourceDependencies(root, path.dirname(installedRoot), plugin.takeover.requiredDependencies);
  require.resolve(`@za38.03/agent-ui-plugins/${id}`);
  const compatibility = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/u).max(100), z.number().int().positive()).parse(plugin.takeover.compatibility);
  const recommendations = Object.entries(compatibility).filter(([api, version]) => catalog.sharedApis?.[api] !== version).map(([api, version]) => ({ api, required: version, installed: catalog.sharedApis?.[api] }));
  const sharedApi = z.string().regex(/^@za38\.03\/agent-ui-plugins\/[a-z][a-z-]*$/u).parse(plugin.takeover.sharedApi);
  require.resolve(sharedApi);
  for (const artifact of z.array(z.strictObject({ path: z.string(), sha256: z.string() })).min(1).parse(plugin.takeover.runtimeFiles)) {
    assertSafeProjectRelativePath(artifact.path, "Plugin runtime artifact");
    await assertNoSymbolicLinkTraversal(installedRoot, artifact.path);
    if (digest(await readFile(path.join(installedRoot, ...artifact.path.split("/")))) !== artifact.sha256) fail("PLUGIN_SOURCE_RUNTIME_INTEGRITY", "Installed runtime does not match its source catalog; rebuild or reinstall the package.");
  }
  const files = new Map<string, Buffer>();
  const targets = new Set<string>();
  const origins: Record<string, string> = {};
  for (const file of z.array(fileSchema).min(3).max(200).parse(plugin.takeover.files)) {
    assertSafeProjectRelativePath(file.target, "Plugin target");
    assertSafeProjectRelativePath(file.path, "Plugin snapshot");
    if (!file.path.startsWith(`sources/takeover/${id}/`) || targets.has(file.target.toLowerCase())) fail("PLUGIN_SOURCE_INVALID_SNAPSHOT", "Snapshot paths or ownership are invalid.");
    await assertNoSymbolicLinkTraversal(installedRoot, file.path);
    const bytes = await readFile(path.join(installedRoot, ...file.path.split("/")));
    if (digest(bytes) !== file.sha256) fail("PLUGIN_SOURCE_INTEGRITY", "Installed source snapshot checksum mismatch.");
    targets.add(file.target.toLowerCase());
    const relocated = application ? Buffer.from(bytes.toString("utf8").replaceAll('"../../framework/', '"../../../framework/').replaceAll('"../../services/', '"../../../services/').replaceAll('"../../agent-ui/', '"../../../agent-ui/').replaceAll('"../../runtime/', '"../../../runtime/')) : bytes;
    files.set(file.target, relocated); origins[file.target] = file.origin;
  }
  for (const file of ["definition.ts", "index.tsx", "manifest.json"]) if (!files.has(file)) fail("PLUGIN_SOURCE_INVALID_SNAPSHOT", "Snapshot lacks its definition or implementation.");
  const manifest = JSON.parse(files.get("manifest.json")!.toString());
  if (manifest.id !== id || manifest.version !== plugin.version) fail("PLUGIN_SOURCE_ID_MISMATCH", "Snapshot changes the Plugin ID.");
  const model = parseAppUIModelJson(await readFile(paths.appUIModelPath, "utf8"));
  const instances = collectAppUIPluginLocations(model).filter(location => location.plugin.pluginId === id).map(location => location.plugin.id).sort();
  const applicationEdits = new Map<string, Buffer>();
  if (application && !sync) {
    for (const [file, entry] of [["index.tsx", "index"], ["definition.ts", "definition"]] as const) {
      const destination = path.join(paths.pluginsRoot, id, file);
      const current = await readFile(destination).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
      if (current) {
        const next = await rewriteImport(destination, `@za38.03/agent-ui-plugins/${id}`, `./source/${entry}`);
        if (!current.equals(next)) applicationEdits.set(file, next);
      }
    }
  }
  const catalogHash = digest(catalogBytes);
  const plan = { pluginId: id, package: { name: pkg.name as string, version: pkg.version as string }, pluginVersion: plugin.version as string,
    catalogHash, stateHash: digest(await stateHash(root) + JSON.stringify(dependencies.identities)), applicationChanges: [...applicationEdits.keys()], files: [...files.keys()].map(file => `${target}/${file}`).sort(), instances,
    ...(targetExists ? { overwriteDirectory: projectRelativePath(root, path.join(paths.sourceRoot, ...target.split("/"))) } : {}),
    sharedDependencies: plugin.takeover.sharedDependencies as string[], dependencyChanges: dependencies.changes,
    compatibility, recommendations, origins };
  const localFiles = sync ? await readCurrentPluginSource(path.join(paths.pluginsRoot, id, "source")) : new Map<string, Buffer>();
  const planHash = digest(JSON.stringify(plan) + JSON.stringify([...localFiles].map(([file, bytes]) => [file, bytes.toString("base64")])));
  return { context, ownership, files, localFiles, model, application, applicationEdits, applicationContractHash, dependencies, plan: { ...plan, planHash } };
}
export async function planPluginSourceTakeover(root: string, input: {pluginId: string}) {
  return (await prepare(root, input.pluginId)).plan;
}

/** Internal apply operation: only Creator's trusted question resume exposes this
 * to the model. A stale plan never silently becomes approval for a new plan. */
export async function takeoverPluginSource(root: string, raw: z.infer<typeof takeoverPluginSourceInputSchema>, run: ResourcePackageRunner = runResourcePackageCommand) {
  return applySource(root, raw, run);
}

/** A newly confirmed compatibility producer owns all of its selected source.
 * Extract the same checked recipes in one transaction and generate its Registry
 * once. This entry is internal to initialization, never an ordinary takeover API.
 */
export async function initializeCompatibilityPluginSources(root: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const before = await stateHash(root);
  const prepared = [];
  // These applications have just been generated from checked templates. Parse
  // their imports without opening a full dependency project for every file.
  const rewriteInitialImport = async (file: string, from: string, to: string): Promise<Buffer> => {
    const source = await readFile(file, "utf8");
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const edits: { start: number; end: number }[] = [];
    for (const node of parsed.statements) {
      if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier) || specifier.text !== from) continue;
      const start = specifier.end - 1 - from.length;
      if (source.slice(start, specifier.end - 1) !== from) fail("PLUGIN_APPLICATION_IMPORT_UNSUPPORTED", "Generated import requires review.");
      edits.push({ start, end: specifier.end - 1 });
    }
    let result = source;
    for (const edit of edits.reverse()) result = result.slice(0, edit.start) + to + result.slice(edit.end);
    return Buffer.from(result);
  };
  for (const id of [...new Set(ids)].sort()) {
    const next = await prepare(root, id, false, rewriteInitialImport);
    if (!next.application || next.plan.overwriteDirectory || next.ownership.plugins[id]) fail("PLUGIN_SOURCE_INITIALIZATION_CONFLICT", "Initial source extraction requires a new application without an existing implementation.");
    if (next.dependencies.changes.length) fail("PLUGIN_SOURCE_DEPENDENCIES_REQUIRED", "Install the confirmed producer dependencies before extracting source.");
    prepared.push(next);
  }
  const first = prepared[0]!;
  const { context: { paths, config }, ownership, model } = first;
  const mutations: { target: string; content: Buffer }[] = [];
  for (const next of prepared) {
    const { pluginId: id } = next.plan;
    mutations.push(...[...next.files].map(([file, content]) => ({ target: `plugins/${id}/source/${file}`, content })));
    mutations.push(...[...next.applicationEdits].map(([file, content]) => ({ target: `plugins/${id}/${file}`, content })));
    ownership.plugins[id] = { pluginId: id, directory: id, implementationRoot: "source",
      applicationContractHash: next.applicationContractHash,
      package: { name: "@za38.03/agent-ui-plugins", version: next.plan.package.version },
      pluginVersion: next.plan.pluginVersion, catalogHash: next.plan.catalogHash, approvedPlanHash: next.plan.planHash,
      origins: Object.fromEntries(Object.entries(next.plan.origins).map(([file, origin]) => [`source/${file}`, origin])),
      sharedDependencies: next.plan.sharedDependencies, compatibility: next.plan.compatibility };
  }
  const ownershipBytes = Buffer.from(JSON.stringify(ownership, null, 2) + "\n");
  const staged = await mkdtemp(path.join(tmpdir(), "agent-ui-initial-source-"));
  try {
    await cp(root, staged, { recursive: true, filter: source => !["node_modules", ".git", "dist"].includes(projectRelativePath(root, source).split("/")[0]!) && !isCreatorMetadataPath(root, source) });
    await symlink(path.join(root, "node_modules"), path.join(staged, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    const stage = await resourcePaths(staged);
    for (const mutation of mutations) {
      const destination = path.join(stage.paths.sourceRoot, ...mutation.target.split("/"));
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, mutation.content);
    }
    await writeFile(path.join(stage.paths.metadataRoot, PLUGIN_OWNERSHIP_FILE), ownershipBytes);
    const generated = await generatePluginRegistry(staged, model, stage);
    mutations.push({ target: path.relative(paths.sourceRoot, paths.generatedPluginRegistryPath).split(path.sep).join("/"), content: Buffer.from(generated.capabilityCatalog.source) });
    if (await stateHash(root) !== before) fail("PLUGIN_SOURCE_PLAN_STALE", "Producer changed while preparing initial source.");
    const lock = await readAgentUISourceLock(root, config);
    await commitAgentUISourceTransaction(root, config, "takeover_plugin_source", mutations, serializeAgentUISourceLock(lock.lock), { nextOwnership: ownershipBytes });
  } finally { await rm(staged, { recursive: true, force: true }); }
}

async function prepareDependencies(root: string, id: string, sync: boolean, prepared: Awaited<ReturnType<typeof prepare>>, run: ResourcePackageRunner) {
  if (!prepared.dependencies.changes.length) return prepared;
  const protectedBefore = await stateHash(root, false), catalogHash = prepared.plan.catalogHash;
  await installPluginSourceDependencies(root, prepared.dependencies, run);
  if (await stateHash(root, false) !== protectedBefore) fail("PLUGIN_SOURCE_PLAN_STALE", "Dependency preparation changed protected project files; source has not been adopted.");
  const next = await prepare(root, id, sync);
  if (next.plan.catalogHash !== catalogHash || next.dependencies.changes.length) fail("PLUGIN_SOURCE_DEPENDENCIES_REQUIRED", "Source dependency preparation is incomplete or replaced the selected package.");
  return next;
}

/** A confirmed merge prepares its declared dependencies before handing source
 * to the model/manual editor. This operation never edits implementation files.
 */
export async function preparePluginSourceSyncDependencies(root: string, input: { pluginId: string; planHash: string }, run: ResourcePackageRunner = runResourcePackageCommand) {
  const prepared = await prepare(root, input.pluginId, true);
  if (prepared.plan.planHash !== input.planHash) fail("PLUGIN_SOURCE_PLAN_STALE", "Package or project changed since confirmation; request a new plan and confirmation.");
  await prepareDependencies(root, input.pluginId, true, prepared, run);
}

async function applySource(root: string, raw: z.infer<typeof takeoverPluginSourceInputSchema>, run: ResourcePackageRunner, resolutions?: Record<string, string | null>) {
  const sync = resolutions !== undefined;
  const input = takeoverPluginSourceInputSchema.parse(raw);
  let prepared = await prepare(root, input.pluginId, sync);
  if (prepared.plan.planHash !== input.planHash) fail("PLUGIN_SOURCE_PLAN_STALE", "Package or project changed since confirmation; request a new plan and confirmation.");
  const { context: { paths, config }, ownership, files, model, application, applicationEdits, applicationContractHash } = prepared;
  let plan = prepared.plan;
  const changes = new Map<string, Buffer | undefined>(files);
  if (sync) {
    const scope = new Set([...prepared.localFiles.keys(), ...files.keys()]);
    for (const file of Object.keys(resolutions!)) if (!scope.has(file)) fail("PLUGIN_SOURCE_SYNC_SCOPE", "Application files and unknown paths cannot enter source merge.");
    changes.clear();
    for (const file of scope) {
      const local = prepared.localFiles.get(file);
      const target = files.get(file);
      let merged: Buffer | undefined;
      if (Object.hasOwn(resolutions!, file)) merged = resolutions![file] === null ? undefined : Buffer.from(resolutions![file]!);
      else if (local === undefined) merged = target;
      else if (target === undefined || local.equals(target)) merged = local;
      else fail("PLUGIN_SOURCE_MERGE_REQUIRED", `Review the current project file and target and provide the desired implementation: ${file}`);
      if (local === undefined ? merged !== undefined : merged === undefined || !local.equals(merged)) changes.set(file, merged);
    }
  }
  if (prepared.dependencies.changes.length) {
    prepared = await prepareDependencies(root, input.pluginId, sync, prepared, run);
    plan = prepared.plan;
  }
  const originalLock = await readAgentUISourceLock(root, config);
  ownership.plugins[input.pluginId] = { pluginId: input.pluginId, directory: input.pluginId,
    ...(application ? { implementationRoot: "source" as const, applicationContractHash } : {}),
    package: { name: "@za38.03/agent-ui-plugins", version: plan.package.version }, pluginVersion: plan.pluginVersion,
    catalogHash: plan.catalogHash, approvedPlanHash: sync ? ownership.plugins[input.pluginId]!.approvedPlanHash : input.planHash,
    ...(sync ? { lastSyncPlanHash: input.planHash } : {}),
    origins: Object.fromEntries(Object.entries(plan.origins).map(([file, origin]) => [application ? `source/${file}` : file, origin])), sharedDependencies: plan.sharedDependencies, compatibility: plan.compatibility };
  const ownershipBytes = Buffer.from(JSON.stringify(ownership, null, 2) + "\n");
  const staged = await mkdtemp(path.join(tmpdir(), "agent-ui-takeover-"));
  try {
    await cp(root, staged, { recursive: true, filter: source => !["node_modules", ".git", "dist"].includes(projectRelativePath(root, source).split("/")[0]!) && !isCreatorMetadataPath(root, source) });
    await symlink(path.join(root, "node_modules"), path.join(staged, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    const stage = await resourcePaths(staged);
    const mutations: { target: string; content?: Buffer | undefined }[] = [...changes].map(([file, content]) => ({ target: `plugins/${input.pluginId}/${application ? "source/" : ""}${file}`, content }));
    mutations.push(...[...applicationEdits].map(([file, content]) => ({ target: `plugins/${input.pluginId}/${file}`, content })));
    for (const mutation of mutations) {
      const destination = path.join(stage.paths.sourceRoot, ...mutation.target.split("/"));
      await mkdir(path.dirname(destination), {recursive: true});
      if (mutation.content === undefined) await rm(destination, { force: true });
      else await writeFile(destination, mutation.content);
    }
    await writeFile(path.join(stage.paths.metadataRoot, PLUGIN_OWNERSHIP_FILE), ownershipBytes);
    const generated = await generatePluginRegistry(staged, model, stage);
    const registry = { target: path.relative(paths.sourceRoot, paths.generatedPluginRegistryPath).split(path.sep).join("/"), content: Buffer.from(generated.capabilityCatalog.source) };
    mutations.push(registry);
    await writeFile(stage.paths.generatedPluginRegistryPath, registry.content);
    const checks: string[] = [];
    await assertCreatorCommitAllowed(root, input.cancelMarker);
    if ((await prepare(root, input.pluginId, sync)).plan.planHash !== plan.planHash) fail("PLUGIN_SOURCE_PLAN_STALE", "Project changed before writing; request confirmation again.");
    await commitAgentUISourceTransaction(root, config, sync ? "sync_plugin_source" : "takeover_plugin_source", mutations.map(({ target, content }) => ({ target, ...(content === undefined ? {} : { content }) })), serializeAgentUISourceLock(originalLock.lock), { nextOwnership: ownershipBytes, cancelMarker: input.cancelMarker });
    return { pluginId: input.pluginId, ownership: "project_source" as const, packageVersion: plan.package.version,
      changedPaths: [...mutations.map(mutation => path.relative(root, path.join(paths.sourceRoot, ...mutation.target.split("/"))).split(path.sep).join("/")), path.relative(root, path.join(paths.metadataRoot, PLUGIN_OWNERSHIP_FILE)).split(path.sep).join("/")], checks };
  } finally { await rm(staged, {recursive: true, force: true}); }
}

/** Called while holding the Operator project lock, after Host journal recovery. */
export async function recoverPluginSourceTakeover(root: string) {
  const { paths, config } = await resourcePaths(root);
  const journal = "source-transaction.json";
  await assertNoSymbolicLinkTraversal(paths.metadataRoot, journal);
  const bytes = await readFile(path.join(paths.metadataRoot, journal)).catch(error => { if (error.code === "ENOENT") return undefined; throw error; });
  if (bytes && ["takeover_plugin_source", "sync_plugin_source"].includes(JSON.parse(bytes.toString("utf8")).itemId)) await recoverPendingAgentUISourceTransaction(root, config);
}

/** Explicit installed-version source synchronization. Application files never enter this plan. */
export async function planPluginSourceSync(root: string, input: { pluginId: string }) {
  const prepared = await prepare(root, input.pluginId, true);
  const scope = new Set([...prepared.localFiles.keys(), ...prepared.files.keys()]);
  const files = [...scope].sort().map(file => ({
    path: file, local: prepared.localFiles.get(file)?.toString("base64") ?? null,
    target: prepared.files.get(file)?.toString("base64") ?? null,
  }));
  return { ...prepared.plan, encoding: "base64" as const, mergeFiles: files };
}

/** Existing differences require explicit resolutions; project-only files are preserved. */
export async function syncPluginSource(root: string, input: { pluginId: string; planHash: string; resolutions?: Record<string, string | null>; cancelMarker?: string }, run: ResourcePackageRunner = runResourcePackageCommand) {
  return applySource(root, { pluginId: input.pluginId, planHash: input.planHash, ...(input.cancelMarker ? { cancelMarker: input.cancelMarker } : {}) }, run, input.resolutions ?? {});
}

async function applicationFiles(directory: string, relative = "", result = new Map<string, Buffer>()): Promise<Map<string, Buffer>> {
  for (const entry of await readdir(path.join(directory, ...relative.split("/")), { withFileTypes: true })) {
    if (!relative && entry.name === "source") continue;
    const file = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) fail("PLUGIN_SOURCE_SYMLINK", "Application files cannot traverse symlinks during source operations.");
    if (entry.isDirectory()) await applicationFiles(directory, file, result);
    else result.set(file, await readFile(path.join(directory, ...file.split("/"))));
  }
  return result;
}
