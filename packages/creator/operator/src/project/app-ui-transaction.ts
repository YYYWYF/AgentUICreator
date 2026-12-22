import { appUIModelJsonHash, stripCopiedAppUIIds } from "./app-ui-serialization";
import { admitAppUIModelCandidate } from "./app-ui-admission";
import { stringifyAppUIModel } from "./app-ui-serialization";
import { remapPluginIdentities, resolveCreatorPluginRefs } from "./app-ui-plugin-refs";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import {
  parseAppUIModel,
  parseAppUIModelJson,
  buildLayoutRefIndex,
  collectAppUIPluginLocations,
  type AppUIModel,
  type AppUILayoutNode,
} from "../framework/contracts/app-ui-model";
import { agentUIModeRegistry } from "../framework/modes/index";
import type { AgentUIWorkspacePolicy, WorkspaceRegion } from "../framework/contracts/agent-ui-workspace";
import { WORKSPACE_REGIONS } from "../framework/contracts/agent-ui-workspace";
import type { AppUIRuntimeModel } from "../framework/contracts/app-ui-runtime-model";
import {
  appUIOperationsSchema,
  applyAppUIOperations,
  lowerWorkspaceRegionMovePlan,
  planWorkspaceRegionMove,
  resolveDefaultPluginRemovalReflow,
  type AppUIOperation,
  type AppUIOperationApplyOptions,
  type AppUIPluginMoveContracts,
  type AppUIPluginTarget,
} from "./app-ui-operations";
import {
  collectPluginProjectFacts,
  generatePluginRegistry,
  generatePluginRegistryFromFacts,
} from "./registry-generator";
import {
  planDefaultPluginInsertion,
  planWorkspaceRegionInsertion,
  pluginMoveContractsForGeneration,
} from "./creator-action-planners";
import {
  buildCreatorActionCatalog,
  type CreatorActionCandidate,
  type CreatorActionKind,
  type CreatorActionBinding,
} from "./creator-action-catalog";
import { readAgentUIProjectConfig } from "./project-mode";
import { resolveAgentUIProjectPaths, operatorConfigForPaths, projectRelativePath, type AgentUIProjectPaths } from "./agent-ui-project-paths";
import type {
  GeneratePluginCatalogResult,
  PluginAsset,
  PluginProjectFacts,
  ProjectIssue,
  UIOperatorConfig,
} from "./types";
import { analyzePluginServiceDeclarations, findOrphanedServiceProvidersAfterRemoval } from "./service-dependency-inspector";
import { projectWorkspaceTopology, WorkspaceTopologyError } from "./workspace-topology";
import { assertCreatorCommitAllowed, creatorCancelMarkerSchemaPattern } from "./creator-cancel-marker";

export const COMPOSITION_REVISION_PATH =
  "composition-revision.generated.json";
const TRANSACTION_DIRECTORY_PATH = ".agent-ui/creator/control";
export const TRANSACTION_JOURNAL_PATH = `${TRANSACTION_DIRECTORY_PATH}/pending-app-ui-transaction.json`;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

/** Admission checks performed before the AppUIModel transaction commits. */
export const APP_UI_MUTATION_ADMISSION_GUARANTEES = [
  "app-ui-model-hash",
  "operation-and-model-schema",
  "capability-and-definition-resolution",
  "active-composition-compile",
  "layout-width-compatibility",
  "plugin-child-slot-contract",
] as const;

export const appUITransactionInputSchema = z.strictObject({
  appUIModelHash: z.string().regex(SHA256_PATTERN),
  operations: appUIOperationsSchema,
  featureRemoval: z.boolean().optional(),
  runtimeSlotWidths: z
    .record(
      z.string().trim().min(1).max(200),
      z.enum(["unknown", "narrow", "wide"]),
    )
    .optional(),
  cancelMarker: z.string().regex(creatorCancelMarkerSchemaPattern).optional(),
});

export type AppUITransactionInput = z.infer<typeof appUITransactionInputSchema>;

interface JournalFileState {
  exists: boolean;
  source?: string | undefined;
  hash: string;
}

interface JournalFile {
  relativePath: string;
  temporaryPath: string;
  before: JournalFileState;
  after: JournalFileState;
}

interface AppUITransactionJournal {
  recoveryStrategy?: "rollback" | undefined;

  transactionId: string;
  files: JournalFile[];
}

export interface AppUITransactionTestOptions {
  /** Internal journal policy; Recovery restores the before state after a crash. */
  recoveryStrategy?: "rollback" | undefined;
  /** Host-only permanent-deletion authority. Never accepted in the Tool input schema. */
  purgePluginId?: string;
  simulateCrashAfterRename?: number | undefined;
  onPrepared?: ((transactionId: string, changes: readonly { relativePath: string; after: string }[]) => Promise<void>) | undefined;
  beforeCommit?: (() => Promise<void>) | undefined;
  afterCommitStarted?: (() => Promise<void>) | undefined;
}

export interface AppUITransactionResult {

  transactionId: string;
  changed: boolean;
  changedPaths: string[];
  mutationFootprint: {
    appUIModel: boolean;
    pluginConfig: boolean;
    generatedRegistry: boolean;
    sourceFiles: boolean;
    runtimeFiles: boolean;
    dependencies: boolean;
    workspaceInfrastructure: boolean;
  };
  appUIModel: {
    beforeHash: string;
    afterHash: string;
  };
  diff: {
    plugins: {
      added: string[];
      removed: string[];
      updated: string[];
    };
    layoutNodes: {
      added: string[];
      removed: string[];
      updated: string[];
    };
    slots: {
      added: string[];
      removed: string[];
      updated: string[];
    };
    capabilityCatalog: {
      changed: boolean;
      addedPluginIds: string[];
      removedPluginIds: string[];
    };
  };
  activeComposition: {
    selectedPluginIds: string[];
    resolvedPluginIds: string[];
    headlessPluginIds: string[];
  };
  warnings: ProjectIssue[];
  snapshotToken: {
    appUIModelHash: string;
    capabilityCatalogSourceHash: string;
    capabilityCatalogRevision: string;
  };
  compositionRevision?: {
    transactionId: string;
    appUIModelHash: string;
    capabilityCatalogRevision: string;
  };
  creatorAction?: {
    actionId: string;
    actionKind: CreatorActionKind;
    status: "ready" | "already_satisfied";
  };
  actionId?: string;
  actionKind?: CreatorActionKind;
  expectedRuntime?: {
    presentInstanceIds?: string[];
    absentInstanceIds?: string[];
  };
  expectedPlacement?: {
    type: "relative";
    instanceId: string;
    anchorInstanceId: string;
    relation: "before" | "after";
  } | {
    type: "plugin_slot";
    instanceId: string;
    parentInstanceId: string;
    slot: string;
  };
  expectedGeometry?: {
    instanceId: string;
    anchorInstanceId: string;
    relation: "before" | "after" | "above" | "below";
    axis: "width" | "height";
    size: string;
  };
  expectedWorkspaceFill?: Array<{
    instanceId: string;
    region: "left" | "center" | "right";
    axis: "width";
    trackIndex: number;
  }>;
  semanticComposition?: {
    operation: "insert_plugin_default" | "insert_plugin_to" | "remove_plugin_default" | "move_plugin_to";
    semanticLoweringSucceeded: true;
    actionId?: string;
    actionKind?: CreatorActionKind;
    actionStatus?: "ready" | "already_satisfied";
    expectedRuntime: {
      presentInstanceIds?: string[];
      absentInstanceIds?: string[];
    };
    expectedPlacement?:
      | {
          type: "relative";
          instanceId: string;
          anchorInstanceId: string;
          relation: "before" | "after";
        }
      | {
          type: "plugin_slot";
          instanceId: string;
          parentInstanceId: string;
          slot: string;
        };
    expectedGeometry?: {
      instanceId: string;
      anchorInstanceId: string;
      relation: "before" | "after" | "above" | "below";
      axis: "width" | "height";
      size: string;
    };
    expectedWorkspaceFill?: Array<{
      instanceId: string;
      region: "left" | "center" | "right";
      axis: "width";
      trackIndex: number;
    }>;
    reflow?: "collapsed-dedicated-region" | "preserved-container";
  };
}

export class AppUITransactionError extends Error {
  readonly code: string;
  readonly details: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppUITransactionError";
    this.code = code;
    this.details = details;
  }
}

class SimulatedTransactionCrash extends Error {}

const projectLockTails = new Map<string, Promise<void>>();

export async function withProjectLock<T>(
  projectRoot: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = path.resolve(projectRoot);
  const previous = projectLockTails.get(key) ?? Promise.resolve();
  let release = (): void => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  projectLockTails.set(key, current);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (projectLockTails.get(key) === current) {
      projectLockTails.delete(key);
    }
  }
}

function hash(source: string): string {
  return createHash("sha256").update(source).digest("hex");
}

function missingHash(): string {
  return hash("<missing>");
}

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

function fileState(source: string | undefined): JournalFileState {
  return source === undefined
    ? { exists: false, hash: missingHash() }
    : { exists: true, source, hash: hash(source) };
}

async function atomicWrite(filePath: string, source: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await writeFile(temporaryPath, source, "utf8");
    await rename(temporaryPath, filePath);
  } finally {
    await unlink(temporaryPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") {
        throw error;
      }
    });
  }
}

async function removeIfPresent(filePath: string): Promise<void> {
  await unlink(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
  });
}

async function restoreState(
  projectRoot: string,
  file: JournalFile,
  state: JournalFileState,
): Promise<void> {
  const absolutePath = path.join(projectRoot, file.relativePath);
  if (state.exists) {
    await atomicWrite(absolutePath, state.source!);
  } else {
    await removeIfPresent(absolutePath);
  }
}

async function restoreBeforeIfOwned(
  projectRoot: string,
  file: JournalFile,
): Promise<void> {
  const absolutePath = path.join(projectRoot, file.relativePath);
  const current = fileState(await readOptional(absolutePath));
  if (current.hash !== file.before.hash && current.hash !== file.after.hash) {
    throw new AppUITransactionError(
      "APP_UI_TRANSACTION_ROLLBACK_CONFLICT",
      `Cannot roll back ${file.relativePath} because it changed outside the transaction.`,
      {
        path: file.relativePath,
        currentHash: current.hash,
        beforeHash: file.before.hash,
        afterHash: file.after.hash,
      },
    );
  }
  await restoreState(projectRoot, file, file.before);
}

async function ensureOperatorDirectory(projectRoot: string): Promise<void> {
  const creatorDirectory = path.join(projectRoot, ".agent-ui", "creator");
  await mkdir(path.join(projectRoot, TRANSACTION_DIRECTORY_PATH), {
    recursive: true,
  });
  await writeFile(
    path.join(creatorDirectory, ".gitignore"),
    "*\n!.gitignore\n",
    { encoding: "utf8", flag: "wx" },
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") {
      throw error;
    }
  });
}

async function writeJournal(
  projectRoot: string,
  journal: AppUITransactionJournal,
): Promise<void> {
  await ensureOperatorDirectory(projectRoot);
  await atomicWrite(
    path.join(projectRoot, TRANSACTION_JOURNAL_PATH),
    `${JSON.stringify(journal, null, 2)}\n`,
  );
}

function parseJournal(input: unknown, appUIModelPath: string, compositionRevisionPath: string, registryPath: string): AppUITransactionJournal {
  const stateSchema = z.strictObject({
    exists: z.boolean(),
    source: z.string().optional(),
    hash: z.string().regex(SHA256_PATTERN),
  });
  const journal = z.strictObject({
    recoveryStrategy: z.literal("rollback").optional(),
    transactionId: z.string().uuid(),
    files: z.array(
      z.strictObject({
        relativePath: z.string().transform(value => value.replaceAll("\\", "/")).refine((value) => [appUIModelPath, compositionRevisionPath, registryPath].includes(value)),
        temporaryPath: z.string().min(1),
        before: stateSchema,
        after: stateSchema,
      }),
    ).min(1).max(3),
  }).parse(input);
  const paths = new Set<string>();
  for (const file of journal.files) {
    if (paths.has(file.relativePath)) {
      throw new Error(`Duplicate transaction file: ${file.relativePath}`);
    }
    paths.add(file.relativePath);
    for (const [label, state] of [
      ["before", file.before],
      ["after", file.after],
    ] as const) {
      if (state.exists !== (state.source !== undefined)) {
        throw new Error(`${file.relativePath} ${label} state is inconsistent.`);
      }
      const actualHash = state.source === undefined ? missingHash() : hash(state.source);
      if (actualHash !== state.hash) {
        throw new Error(`${file.relativePath} ${label} hash is invalid.`);
      }
    }
    if (!file.after.exists) {
      throw new Error(`${file.relativePath} after state must exist.`);
    }
  }
  return journal;
}

export async function recoverPendingAppUITransaction(
  projectRoot: string,
): Promise<void> {
  const journalPath = path.join(projectRoot, TRANSACTION_JOURNAL_PATH);
  const source = await readOptional(journalPath);
  if (source === undefined) {
    return;
  }
  let journal: AppUITransactionJournal;
  try {
    const projectConfig = await readAgentUIProjectConfig(projectRoot);
    const paths = resolveAgentUIProjectPaths(projectRoot, projectConfig.config);
    const appUIModelPath = projectRelativePath(projectRoot, paths.appUIModelPath);
    const compositionRevisionPath = path.posix.join(path.posix.dirname(appUIModelPath), COMPOSITION_REVISION_PATH);
    const registryPath = projectRelativePath(projectRoot, paths.generatedPluginRegistryPath);
    journal = parseJournal(JSON.parse(source) as unknown, appUIModelPath, compositionRevisionPath, registryPath);
  } catch (error) {
    throw new AppUITransactionError(
      "APP_UI_TRANSACTION_JOURNAL_INVALID",
      "The pending AppUI transaction journal is invalid; refusing to overwrite project files.",
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }

  const controlDirectory = path.resolve(
    projectRoot,
    TRANSACTION_DIRECTORY_PATH,
  );
  for (const file of journal.files) {
    const temporaryPath = path.resolve(file.temporaryPath);
    const expected = path.join(controlDirectory, journal.transactionId + "-" + path.posix.basename(file.relativePath) + ".tmp");
    if (path.relative(expected, temporaryPath) !== "") {
      throw new AppUITransactionError(
        "APP_UI_TRANSACTION_JOURNAL_INVALID",
        "The pending AppUI transaction journal references an invalid temporary path.",
        { temporaryPath: file.temporaryPath },
      );
    }
  }

  for (const file of journal.files) {
    const current = fileState(
      await readOptional(path.join(projectRoot, file.relativePath)),
    );
    if (current.hash !== file.before.hash && current.hash !== file.after.hash) {
      throw new AppUITransactionError(
        "APP_UI_TRANSACTION_RECOVERY_CONFLICT",
        `Cannot recover transaction ${journal.transactionId} because ${file.relativePath} changed outside the transaction.`,
        {
          path: file.relativePath,
          currentHash: current.hash,
          beforeHash: file.before.hash,
          afterHash: file.after.hash,
        },
      );
    }
  }

  for (const file of journal.files) {
    await restoreState(projectRoot, file, journal.recoveryStrategy === "rollback" ? file.before : file.after);
    await removeIfPresent(file.temporaryPath);
  }
  await removeIfPresent(journalPath);
}

function generatedCapabilityPluginIds(source: string | undefined): string[] {
  if (source === undefined) return [];
  return [...source.matchAll(/manifest:\s*\{\s*"id":\s*"([^"]+)"/gu)]
    .flatMap((match) => match[1] === undefined ? [] : [match[1]])
    .sort();
}

function validateMountSemantics(model: AppUIModel): ProjectIssue[] {
  return collectAppUIPluginLocations(model)
    .filter(({ plugin, target }) => !plugin.enabled && target.type !== "application")
    .map(({ plugin }) => ({
      code: "disabled-plugin-in-tree",
      message: `Disabled plugin instance "${plugin.id}" remains in the authoring tree but will not render.`,
    }));
}

function mapInstances(model: AppUIModel): Map<string, string> {
  return new Map(
    collectAppUIPluginLocations(model).map(({ plugin, target, index }) => [
      plugin.id,
      JSON.stringify({
        plugin,
        target:
          target.type === "layout_slot"
            ? { type: target.type, slotPath: target.slotPath }
            : target,
        index,
      }),
    ]),
  );
}

function mapLayoutNodes(root: AppUILayoutNode): Map<string, string> {
  const refs = buildLayoutRefIndex(root);
  return new Map(
    [...refs.byRef.entries()].map(([ref, node]) => [
      ref,
      JSON.stringify(node),
    ]),
  );
}

function mapSlots(model: AppUIModel): Map<string, string> {
  const refs = buildLayoutRefIndex(model.root);
  return new Map(
    [...refs.byRef.entries()]
      .filter(([, node]) => node.type === "slot")
      .map(([ref, node]) => [ref, JSON.stringify(node)]),
  );
}

function changedKeys(
  before: Map<string, string>,
  after: Map<string, string>,
): { added: string[]; removed: string[]; updated: string[] } {
  const added = [...after.keys()].filter((key) => !before.has(key)).sort();
  const removed = [...before.keys()].filter((key) => !after.has(key)).sort();
  const updated = [...after.keys()]
    .filter((key) => before.has(key) && before.get(key) !== after.get(key))
    .sort();
  return { added, removed, updated };
}

export async function commitFiles(
  projectRoot: string,
  transactionId: string,
  changes: Array<{ relativePath: string; before: string | undefined; after: string }>,
  options: AppUITransactionTestOptions,
  cancelMarker?: string,
): Promise<void> {
  const files: JournalFile[] = changes.map((change) => ({
    relativePath: change.relativePath.replaceAll("\\", "/"),
    temporaryPath: path.join(
      projectRoot,
      TRANSACTION_DIRECTORY_PATH,
      `${transactionId}-${path.basename(change.relativePath)}.tmp`,
    ),
    before: fileState(change.before),
    after: fileState(change.after),
  }));
  const journal: AppUITransactionJournal = {
    ...(options.recoveryStrategy === undefined ? {} : { recoveryStrategy: options.recoveryStrategy }),
    transactionId,
    files,
  };

  let renameCount = 0;
  try {
    await ensureOperatorDirectory(projectRoot);
    await options.onPrepared?.(transactionId, changes);
    await writeJournal(projectRoot, journal);
    for (const file of files) {
      await writeFile(file.temporaryPath, file.after.source!, "utf8");
    }
    await options.beforeCommit?.();
    await assertCreatorCommitAllowed(projectRoot, cancelMarker);
    for (const file of files) {
      await rename(file.temporaryPath, path.join(projectRoot, file.relativePath));
      renameCount += 1;
      if (renameCount === 1) await options.afterCommitStarted?.();
      if (options.simulateCrashAfterRename === renameCount) {
        throw new SimulatedTransactionCrash("Simulated AppUI transaction crash");
      }
    }
    await removeIfPresent(path.join(projectRoot, TRANSACTION_JOURNAL_PATH));
  } catch (error) {
    if (error instanceof SimulatedTransactionCrash) {
      throw error;
    }
    try {
      for (const file of files) {
        if (renameCount > 0) await restoreBeforeIfOwned(projectRoot, file);
        await removeIfPresent(file.temporaryPath);
      }
      await removeIfPresent(path.join(projectRoot, TRANSACTION_JOURNAL_PATH));
    } catch (rollbackError) {
      throw new AppUITransactionError(
        "APP_UI_TRANSACTION_ROLLBACK_FAILED",
        "AppUI transaction failed and could not be rolled back completely.",
        {
          cause: error instanceof Error ? error.message : String(error),
          rollbackCause:
            rollbackError instanceof Error
              ? rollbackError.message
              : String(rollbackError),
        },
      );
    }
    throw error;
  }
}

function semanticModelSource(
  before: AppUIModel,
  beforeSource: string,
  after: AppUIModel,
): string {
  return JSON.stringify(before) === JSON.stringify(after)
    ? beforeSource
    : stringifyAppUIModel(after);
}

function authoringTargetForInstance(
  model: AppUIModel,
  instanceId: string,
): AppUIPluginTarget | undefined {
  const location = collectAppUIPluginLocations(model).find(
    ({ plugin }) => plugin.id === instanceId,
  );
  if (location === undefined) return undefined;
  if (location.target.type === "application") {
    return { type: "application" };
  }
  if (location.target.type === "plugin_slot") {
    return {
      type: "plugin_slot",
      parentInstanceId: location.target.parentInstanceId,
      slot: location.target.slot,
    };
  }
  const slotRef = buildLayoutRefIndex(model.root).byPath.get(
    location.target.slotPath,
  );
  return slotRef === undefined
    ? undefined
    : { type: "layout_slot", slotRef };
}

type SemanticInsertPluginDefault = Extract<
  AppUIOperation,
  { type: "insert_plugin_default" }
>;

type SemanticRemovePluginDefault = Extract<
  AppUIOperation,
  { type: "remove_plugin_default" }
>;

type SemanticMovePluginTo = Extract<
  AppUIOperation,
  { type: "move_plugin_to" }
>;

interface SemanticLoweringResult {
  operations: AppUIOperation[];
  semanticComposition: NonNullable<AppUITransactionResult["semanticComposition"]>;
  pluginMoveContracts?: AppUIPluginMoveContracts | undefined;
  workspacePolicy?: AgentUIWorkspacePolicy | undefined;
}

interface CreatorActionExecutionResolution {
  candidate: CreatorActionCandidate;
  binding: CreatorActionBinding;
  generation: GeneratePluginCatalogResult;
  projectFacts: PluginProjectFacts;
}

function semanticCompositionForAlreadySatisfiedAction(
  candidate: CreatorActionCandidate,
): NonNullable<AppUITransactionResult["semanticComposition"]> {
  const base = {
    semanticLoweringSucceeded: true as const,
    actionId: candidate.actionId,
    actionKind: candidate.kind,
    actionStatus: "already_satisfied" as const,
  };
  if (candidate.kind === "add_existing_plugin") {
    return {
      ...base,
      operation: candidate.effect.type === "workspace_region" ? "insert_plugin_to" : "insert_plugin_default",
      expectedRuntime: {
        presentInstanceIds: candidate.target.instanceId === undefined
          ? []
          : [candidate.target.instanceId],
      },
    };
  }
  if (candidate.kind === "remove_plugin") {
    return {
      ...base,
      operation: "remove_plugin_default",
      expectedRuntime: {
        absentInstanceIds: candidate.target.instanceId === undefined
          ? []
          : [candidate.target.instanceId],
      },
    };
  }

  const expectedPlacement = candidate.effect.type === "relative"
    ? {
        type: "relative" as const,
        instanceId: candidate.target.instanceId!,
        anchorInstanceId: candidate.effect.anchorInstanceId,
        relation: candidate.effect.relation,
      }
    : candidate.effect.type === "plugin_slot"
      ? {
          type: "plugin_slot" as const,
          instanceId: candidate.target.instanceId!,
          parentInstanceId: candidate.effect.parentInstanceId,
          slot: candidate.effect.slot,
        }
      : undefined;
  return {
    ...base,
    operation: "move_plugin_to",
    expectedRuntime: {
      presentInstanceIds: candidate.target.instanceId === undefined
        ? []
        : [candidate.target.instanceId],
    },
    ...(expectedPlacement === undefined ? {} : { expectedPlacement }),
  };
}

async function resolveCreatorActionExecution(
  projectRoot: string,
  config: UIOperatorConfig,
  paths: AgentUIProjectPaths,
  model: AppUIModel,
  appUIModelHash: string,
  operation: Extract<AppUIOperation, { type: "execute_creator_action" }>,
  workspacePolicy: AgentUIWorkspacePolicy,
): Promise<CreatorActionExecutionResolution> {
  const projectFacts = await collectPluginProjectFacts(projectRoot, config, paths);
  const generation = await generatePluginRegistryFromFacts(model, projectFacts);
  const catalog = await buildCreatorActionCatalog({
    model,
    generation,
    projectFacts,
    appUIModelHash,
    workspacePolicy,
  });
  const candidate = catalog.candidates.find(
    (entry) => entry.actionId === operation.actionId,
  );
  const binding = catalog.bindings.get(operation.actionId);
  if (candidate === undefined || binding === undefined) {
    throw new AppUITransactionError(
      "CREATOR_ACTION_NOT_AVAILABLE",
      `Creator Action "${operation.actionId}" is not available in the current Action Catalog.`,
      {
        actionId: operation.actionId,
        revision: catalog.revision,
      },
    );
  }
  return { candidate, binding, generation, projectFacts };
}

function isHeadlessLifecycleOperation(
  operation: AppUIOperation,
): operation is Extract<
  AppUIOperation,
  {
    type:
      | "remove_plugin"
      | "remove_plugin_default"
      | "replace_plugin"
      | "set_plugin_enabled";
  }
> {
  return (
    operation.type === "remove_plugin" ||
    operation.type === "remove_plugin_default" ||
    operation.type === "replace_plugin" ||
    operation.type === "set_plugin_enabled"
  );
}

async function assertHeadlessPluginLifecycleProtected(
  generateCurrentRegistry: (model: AppUIModel) => Promise<GeneratePluginCatalogResult>,
  model: AppUIModel,
  operations: readonly AppUIOperation[],
  generation?: GeneratePluginCatalogResult,
  purgePluginId?: string,
): Promise<GeneratePluginCatalogResult | undefined> {
  const lifecycleOperations = operations.filter(isHeadlessLifecycleOperation);
  if (lifecycleOperations.length === 0) return generation;

  const currentGeneration = generation ?? await generateCurrentRegistry(model);
  const headlessPluginIds = new Set(
    currentGeneration.assets
      .filter((asset) => asset.capabilities.includes("headless"))
      .map((asset) => asset.pluginId),
  );
  const locations = new Map(
    collectAppUIPluginLocations(model).map((location) => [location.plugin.id, location]),
  );

  for (const operation of lifecycleOperations) {
    if (operation.type === "set_plugin_enabled" && operation.enabled) continue;
    const location = locations.get(operation.instanceId);
    const targetPluginId = location?.plugin.pluginId;
    if (targetPluginId === purgePluginId && (operation.type === "remove_plugin" || operation.type === "remove_plugin_default")) continue;
    const targetIsHeadless = targetPluginId !== undefined && headlessPluginIds.has(targetPluginId);
    const replacementIsHeadless = operation.type === "replace_plugin" &&
      headlessPluginIds.has(operation.replacement.pluginId);
    if (!targetIsHeadless && !replacementIsHeadless) continue;

    throw new AppUITransactionError(
      "HEADLESS_PLUGIN_LIFECYCLE_PROTECTED",
      "Generic AppUIModel mutation cannot remove, disable, or replace a Headless Plugin. Use an explicit capability/service lifecycle contract.",
      {
        operation: operation.type,
        instanceId: operation.instanceId,
        ...(targetPluginId === undefined ? {} : { pluginId: targetPluginId }),
        ...(replacementIsHeadless && operation.type === "replace_plugin"
          ? { replacementPluginId: operation.replacement.pluginId }
          : {}),
      },
    );
  }
  return currentGeneration;
}


function semanticPlacementError(
  code:
    | "AUTHORING_DEFAULT_PLACEMENT_UNAVAILABLE"
    | "AUTHORING_DEFAULT_PLACEMENT_AMBIGUOUS"
    | "AUTHORING_DEFAULT_PLACEMENT_UNSUPPORTED",
  message: string,
  details?: unknown,
): never {
  throw new AppUITransactionError(code, message, details);
}


async function lowerSemanticCompositionOperations(
  generateCurrentRegistry: (model: AppUIModel) => Promise<GeneratePluginCatalogResult>,
  model: AppUIModel,
  operations: readonly AppUIOperation[],
  currentGeneration?: GeneratePluginCatalogResult,
  workspacePolicy?: AgentUIWorkspacePolicy,
): Promise<SemanticLoweringResult | undefined> {
  const semanticOperations = operations.filter(
    (
      operation,
    ): operation is
      | SemanticInsertPluginDefault
      | SemanticRemovePluginDefault
      | SemanticMovePluginTo =>
      operation.type === "insert_plugin_default" ||
      operation.type === "remove_plugin_default" ||
      operation.type === "move_plugin_to",
  );
  if (semanticOperations.length === 0) return undefined;
  if (semanticOperations.length !== 1 || operations.length !== 1) {
    if (semanticOperations.some((operation) => operation.type === "move_plugin_to")) {
      throw new AppUITransactionError(
        "AUTHORING_MOVE_UNSUPPORTED",
        "A semantic Plugin move must be the only operation in its transaction.",
        { operationCount: operations.length, semanticOperationCount: semanticOperations.length },
      );
    }
    semanticPlacementError(
      "AUTHORING_DEFAULT_PLACEMENT_UNSUPPORTED",
      "A Productized semantic Plugin operation must be the only operation in its transaction.",
      { operationCount: operations.length, semanticOperationCount: semanticOperations.length },
    );
  }

  const operation = semanticOperations[0]!;
  if (operation.type === "move_plugin_to") {
    const generation = currentGeneration ?? await generateCurrentRegistry(model);
    const pluginMoveContracts = pluginMoveContractsForGeneration(generation);
    const expectedPlacement = operation.placement.type === "relative"
      ? {
          type: "relative" as const,
          instanceId: operation.instanceId,
          anchorInstanceId: operation.placement.anchorInstanceId,
          relation: operation.placement.relation,
        }
      : operation.placement.type === "plugin_slot"
        ? {
            type: "plugin_slot" as const,
            instanceId: operation.instanceId,
            parentInstanceId: operation.placement.parentInstanceId,
          slot: operation.placement.slot,
        }
      : undefined;
    return {
      operations: [operation],
      pluginMoveContracts,
      ...(workspacePolicy === undefined ? {} : { workspacePolicy }),
      semanticComposition: {
        operation: "move_plugin_to",
        semanticLoweringSucceeded: true,
        expectedRuntime: {
          presentInstanceIds: [operation.instanceId],
        },
        ...(expectedPlacement === undefined ? {} : { expectedPlacement }),
      },
    };
  }
  if (operation.type === "remove_plugin_default") {
    const reflow = resolveDefaultPluginRemovalReflow(
      model,
      operation.instanceId,
      workspacePolicy,
    );
    return {
      operations: [operation],
      semanticComposition: {
        operation: "remove_plugin_default",
        semanticLoweringSucceeded: true,
        expectedRuntime: {
          absentInstanceIds: [operation.instanceId],
        },
        reflow,
      },
    };
  }

  const sharedGeneration = currentGeneration ?? await generateCurrentRegistry(model);
  const sharedPlan = planDefaultPluginInsertion(
    model,
    operation,
    sharedGeneration,
  );
  return {
    operations: sharedPlan.operations,
    semanticComposition: {
      operation: "insert_plugin_default",
      semanticLoweringSucceeded: true,
      expectedRuntime: {
        presentInstanceIds: [operation.plugin.id],
      },
      ...(sharedPlan.expectedGeometry === undefined ? {} : { expectedGeometry: sharedPlan.expectedGeometry }),
      ...(sharedPlan.expectedPlacement === undefined ? {} : { expectedPlacement: sharedPlan.expectedPlacement }),
    },
  };
}

function widthSensitiveTargets(
  beforeModel: AppUIModel,
  operations: readonly AppUIOperation[],
): Map<string, AppUIPluginTarget> {
  const targets = new Map<string, AppUIPluginTarget>();
  for (const operation of operations) {
    switch (operation.type) {
      case "insert_plugin":
        if (operation.target.type !== "application") {
          targets.set(operation.plugin.id, operation.target);
        }
        break;
      case "move_plugin":
        if (operation.target.type !== "application") {
          targets.set(operation.instanceId, operation.target);
        }
        break;
      case "move_plugin_to":
        if (operation.placement.type === "plugin_slot") {
          targets.set(operation.instanceId, {
            type: "plugin_slot",
            parentInstanceId: operation.placement.parentInstanceId,
            slot: operation.placement.slot,
          });
        }
        break;
      case "replace_plugin": {
        const target = authoringTargetForInstance(beforeModel, operation.instanceId);
        if (target !== undefined && target.type !== "application") {
          targets.set(operation.replacement.id, target);
        }
        break;
      }
      default:
        break;
    }
  }
  return targets;
}

function assertPluginWidthCompatibility(
  beforeModel: AppUIModel,
  model: AppUIRuntimeModel,
  operations: readonly AppUIOperation[],
  assets: readonly {
    pluginId: string;
    layoutWidth?: "narrow" | "wide" | undefined;
  }[],
  runtimeSlotWidths: Readonly<Record<string, "unknown" | "narrow" | "wide">>,
  identityChanges: ReadonlyMap<string, string> = new Map(),
): void {
  const assetsById = new Map(assets.map((asset) => [asset.pluginId, asset]));
  for (const [instanceId, target] of widthSensitiveTargets(beforeModel, operations)) {
    const instance = model.pluginInstances[identityChanges.get(instanceId) ?? instanceId];
    const slotId = instance?.mount?.slotId;
    if (
      instance === undefined ||
      slotId === undefined ||
      assetsById.get(instance.pluginId)?.layoutWidth !== "wide" ||
      runtimeSlotWidths[slotId] !== "narrow"
    ) {
      continue;
    }
    throw new AppUITransactionError(
      "PLUGIN_WIDTH_INCOMPATIBLE",
      `UI plugin "${instance.pluginId}" requires a wide container, but its current container is narrow.`,
      {
        pluginId: instance.pluginId,
        instanceId,
        target,
        requiredWidth: "wide",
        actualWidthClass: "narrow",
      },
    );
  }
}

async function runTransaction(
  projectRoot: string,
  input: AppUITransactionInput,
  options: AppUITransactionTestOptions,
): Promise<AppUITransactionResult> {
  await recoverPendingAppUITransaction(projectRoot);
  const projectConfig = await readAgentUIProjectConfig(projectRoot);
  const paths = resolveAgentUIProjectPaths(projectRoot, projectConfig.config);
  const effectiveConfig = operatorConfigForPaths(paths);
  const generateCurrentRegistry = (model: AppUIModel) =>
    generatePluginRegistry(projectRoot, model, { config: effectiveConfig, paths });
  const appUIModelRelativePath = projectRelativePath(projectRoot, paths.appUIModelPath);
  const compositionRevisionRelativePath = path.posix.join(path.posix.dirname(appUIModelRelativePath), "composition-revision.generated.json");
  const registryRelativePath = projectRelativePath(projectRoot, paths.generatedPluginRegistryPath);
  const workspacePolicy = agentUIModeRegistry.get(
    projectConfig.config.mode,
  ).workspace;
  const appUIModelPath = paths.appUIModelPath;
  const registryPath = paths.generatedPluginRegistryPath;
  const beforeModelSource = await readFile(appUIModelPath, "utf8");
  const beforeHash = hash(beforeModelSource);
  if (beforeHash !== input.appUIModelHash) {
    throw new AppUITransactionError(
      "APP_UI_MODEL_HASH_CONFLICT",
      "AppUIModel changed after it was inspected. Inspect the project again and retry with the new hash.",
      { expectedHash: input.appUIModelHash, actualHash: beforeHash },
    );
  }

  let beforeModel: AppUIModel;
  let afterModel: AppUIModel;
  let loweredOperations: AppUIOperation[] = input.operations as AppUIOperation[];
  let semanticComposition: AppUITransactionResult["semanticComposition"];
  let operationApplyOptions: AppUIOperationApplyOptions | undefined;
  let creatorAction: AppUITransactionResult["creatorAction"];
  let currentGeneration: GeneratePluginCatalogResult | undefined;
  let projectFacts: PluginProjectFacts | undefined;
  let requestedWorkspaceInsert: { region: WorkspaceRegion; instanceId: string; trackIndex: number } | undefined;
  let identityChanges = new Map<string, string>();
  try {
    beforeModel = parseAppUIModelJson(beforeModelSource);
    input = { ...input, operations: resolveCreatorPluginRefs(input.operations, beforeModel) };
    loweredOperations = input.operations as AppUIOperation[];
    if (
      input.operations.some((operation) => operation.type === "execute_creator_action") &&
      input.operations.length !== 1
    ) {
      throw new AppUITransactionError(
        "CREATOR_ACTION_TRANSACTION_INVALID",
        "execute_creator_action must be the only operation in its transaction.",
        { operationCount: input.operations.length },
      );
    }

    if (!input.operations.some((operation) => operation.type === "execute_creator_action")) {
      currentGeneration = await assertHeadlessPluginLifecycleProtected(
        generateCurrentRegistry,
        beforeModel,
        loweredOperations,
        undefined,
        options.purgePluginId,
      );
    }

    const requestedOperation = loweredOperations[0];
    if (requestedOperation?.type === "execute_creator_action") {
      const resolved = await resolveCreatorActionExecution(
        projectRoot,
        effectiveConfig,
        paths,
        beforeModel,
        input.appUIModelHash,
        requestedOperation,
        workspacePolicy,
      );
      currentGeneration = resolved.generation;
      projectFacts = resolved.projectFacts;
      creatorAction = {
        actionId: resolved.candidate.actionId,
        actionKind: resolved.candidate.kind,
        status: resolved.candidate.status,
      };
      if (resolved.binding.status === "already_satisfied") {
        loweredOperations = [];
        semanticComposition = semanticCompositionForAlreadySatisfiedAction(
          resolved.candidate,
        );
      } else {
        if (resolved.binding.operation.type === "workspace_region_insert") {
          const plan = planWorkspaceRegionInsertion(
            beforeModel, resolved.binding.operation.plugin,
            resolved.binding.operation.region, resolved.generation, workspacePolicy,
          );
          loweredOperations = plan.operations;
          requestedWorkspaceInsert = {
            region: plan.region, instanceId: plan.instanceId, trackIndex: plan.trackIndex,
          };
          semanticComposition = {
            operation: "insert_plugin_to",
            semanticLoweringSucceeded: true,
            expectedRuntime: { presentInstanceIds: [plan.instanceId] },
            expectedWorkspaceFill: [{
              instanceId: plan.instanceId,
              region: plan.region,
              axis: "width",
              trackIndex: plan.trackIndex,
            }],
          };
        } else if (resolved.binding.operation.type === "workspace_region_move") {
          const workspacePlan = planWorkspaceRegionMove(
            beforeModel,
            resolved.binding.operation,
            workspacePolicy,
          );
          loweredOperations = lowerWorkspaceRegionMovePlan(workspacePlan);
          operationApplyOptions = { workspacePolicy };
          semanticComposition = {
            operation: "move_plugin_to",
            semanticLoweringSucceeded: true,
            expectedRuntime: {
              presentInstanceIds: [resolved.binding.operation.instanceId],
            },
            ...(workspacePlan.expectedPlacement === undefined
              ? {}
              : { expectedPlacement: workspacePlan.expectedPlacement }),
          };
        } else {
          loweredOperations = [resolved.binding.operation];
        }
      }
    }

    if (semanticComposition === undefined) {
      const lowered = await lowerSemanticCompositionOperations(
        generateCurrentRegistry,
        beforeModel,
        loweredOperations,
        currentGeneration,
        workspacePolicy,
      );
      if (lowered !== undefined) {
        loweredOperations = lowered.operations;
        semanticComposition = lowered.semanticComposition;
        if (lowered.pluginMoveContracts !== undefined) {
          operationApplyOptions = {
            pluginMoveContracts: lowered.pluginMoveContracts,
            workspacePolicy,
          };
        }
      }
    }
    if (creatorAction !== undefined && semanticComposition !== undefined) {
      semanticComposition = {
        ...semanticComposition,
        actionId: creatorAction.actionId,
        actionKind: creatorAction.actionKind,
        actionStatus: creatorAction.status,
      };
    }
    currentGeneration = await assertHeadlessPluginLifecycleProtected(
      generateCurrentRegistry,
      beforeModel,
      loweredOperations,
      currentGeneration,
      options.purgePluginId,
    );
    afterModel = applyAppUIOperations(
      beforeModel,
      loweredOperations,
      operationApplyOptions ?? { workspacePolicy },
    );
    if (input.featureRemoval === true) {
      if (loweredOperations.some((operation) => operation.type !== "remove_plugin" && operation.type !== "remove_plugin_default")) {
        throw new AppUITransactionError("FEATURE_REMOVAL_OPERATION_INVALID", "Feature cleanup requires only Plugin composition removals.");
      }
      const assets = currentGeneration !== undefined && currentGeneration.errors.length === 0
        ? currentGeneration.assets : [];
      const declarations = analyzePluginServiceDeclarations(projectRoot, assets, paths.sourceRoot);
      const remainingIds = new Set(collectAppUIPluginLocations(afterModel).map(({ plugin }) => plugin.id));
      const removedIds = new Set(collectAppUIPluginLocations(beforeModel)
        .filter(({ plugin }) => !remainingIds.has(plugin.id)).map(({ plugin }) => plugin.id));
      // Recompute after every cleanup round. Explicit opt-in is the lifecycle
      // authority here; generic headless removal remains protected above.
      while (true) {
        const candidates = findOrphanedServiceProvidersAfterRemoval(beforeModel, assets, declarations, removedIds);
        if (candidates.length === 0) break;
        const cleanupOperations: AppUIOperation[] = candidates.map((candidate) => ({
          type: "remove_plugin", instanceId: candidate.providerInstanceId,
        }));
        afterModel = applyAppUIOperations(afterModel, cleanupOperations, { workspacePolicy });
        candidates.forEach((candidate) => removedIds.add(candidate.providerInstanceId));
        loweredOperations.push(...cleanupOperations);
      }
      if (semanticComposition !== undefined) {
        semanticComposition.expectedRuntime.absentInstanceIds = [...removedIds].sort();
      }
    }
    const workspaceInsert = requestedWorkspaceInsert;
    if (workspaceInsert !== undefined) {
      const actual = projectWorkspaceTopology(afterModel, workspacePolicy).regions[workspaceInsert.region];
      if (actual?.index !== workspaceInsert.trackIndex || actual.branch.type !== "panel" ||
          actual.branch.child.type !== "slot" ||
          !actual.branch.child.plugins.some((plugin) => plugin.id === workspaceInsert.instanceId)) {
        throw new AppUITransactionError(
          "WORKSPACE_INSERT_PLACEMENT_MISMATCH",
          `The inserted Plugin did not occupy Workspace.${workspaceInsert.region}.`,
        );
      }
    }
    if (creatorAction !== undefined && semanticComposition !== undefined) {
      try {
        const beforeTopology = projectWorkspaceTopology(beforeModel, workspacePolicy);
        const afterTopology = projectWorkspaceTopology(afterModel, workspacePolicy);
        const beforeRegions = WORKSPACE_REGIONS.filter((region) => beforeTopology.regions[region] !== undefined);
        const afterRegions = WORKSPACE_REGIONS.filter((region) => afterTopology.regions[region] !== undefined);
        if (beforeRegions.join(",") !== afterRegions.join(",") && requestedWorkspaceInsert === undefined) {
          semanticComposition.expectedWorkspaceFill = afterRegions.map((region) => {
            const occupancy = afterTopology.regions[region];
            if (occupancy?.branch.type !== "panel" || occupancy.branch.child.type !== "slot") {
              throw new AppUITransactionError("WORKSPACE_FILL_EXPECTATION_UNAVAILABLE", "A materialized Workspace Region must have a direct Panel and Slot.");
            }
            const plugin = occupancy.branch.child.plugins.find((item) => item.enabled);
            if (plugin === undefined) {
              throw new AppUITransactionError("WORKSPACE_FILL_EXPECTATION_UNAVAILABLE", "A materialized Workspace Region must have an enabled Plugin.");
            }
            return {
              instanceId: plugin.id,
              region,
              axis: "width" as const,
              trackIndex: occupancy.index,
            };
          });
        }
      } catch (error) {
        if (!(error instanceof WorkspaceTopologyError)) throw error;
        // Non-Workspace layouts have no Workspace fill expectation.
      }
    }
    // Editing uses snapshot identities for the entire batch. Rebase structural
    // identities only after moves/removals and translate runtime receipt checks.
    const editedLocations = collectAppUIPluginLocations(afterModel);
    afterModel = parseAppUIModel(stripCopiedAppUIIds(afterModel, beforeModelSource));
    const normalizedIds = new Map(collectAppUIPluginLocations(afterModel).map(location => [location.path, location.plugin.id]));
    identityChanges = new Map(editedLocations.map(location => [location.plugin.id, normalizedIds.get(location.path)!]));
    if (semanticComposition !== undefined) {
      const absentIds = semanticComposition.expectedRuntime.absentInstanceIds;
      semanticComposition = remapPluginIdentities(semanticComposition, identityChanges);
      if (absentIds !== undefined) {
        const presentIds = new Set(normalizedIds.values());
        semanticComposition.expectedRuntime.absentInstanceIds = absentIds.filter(id => !presentIds.has(id));
      }
    }
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
    ) {
      throw error;
    }
    throw new AppUITransactionError(
      "APP_UI_MODEL_INVALID",
      "The semantic operations do not produce a valid AppUIModel.",
      { cause: error instanceof Error ? error.message : String(error) },
    );
  }

  const { generation, runtimeModel } = await admitAppUIModelCandidate(
    projectRoot, afterModel, effectiveConfig, paths, projectFacts,
  );
  assertPluginWidthCompatibility(
    beforeModel, runtimeModel, loweredOperations, generation.assets,
    input.runtimeSlotWidths ?? {},
    identityChanges,
  );
  const warnings = validateMountSemantics(afterModel);
  const afterModelSource = semanticModelSource(
    beforeModel,
    beforeModelSource,
    afterModel,
  );
  const afterHash = hash(afterModelSource);
  const beforeRegistrySource = await readOptional(registryPath);
  const transactionId = randomUUID();
  const compositionRevision = {
    transactionId,
    appUIModelHash: afterHash,
    appUIModelJsonHash: appUIModelJsonHash(afterModelSource),
    capabilityCatalogRevision: generation.capabilityCatalog.revision,
  };
  const compositionRevisionPath = path.join(
    projectRoot,
    compositionRevisionRelativePath,
  );
  const beforeCompositionRevisionSource = await readOptional(
    compositionRevisionPath,
  );
  const afterCompositionRevisionSource =
    `${JSON.stringify(compositionRevision, null, 2)}\n`;
  const catalogChanged =
    beforeRegistrySource !== generation.capabilityCatalog.source;
  const changes = [
    ...(catalogChanged
      ? [{
          relativePath: compositionRevisionRelativePath,
          before: beforeCompositionRevisionSource,
          after: afterCompositionRevisionSource,
        }]
      : []),
    {
      relativePath: appUIModelRelativePath,
      before: beforeModelSource,
      after: afterModelSource,
    },
    {
      relativePath: registryRelativePath,
      before: beforeRegistrySource,
      after: generation.capabilityCatalog.source,
    },
  ].filter((change) => change.before !== change.after);
  if (changes.length > 0) {
    await commitFiles(projectRoot, transactionId, changes, options, input.cancelMarker);
  }

  const beforeCapabilityPluginIds = generatedCapabilityPluginIds(
    beforeRegistrySource,
  );
  const afterCapabilityPluginIds = generation.capabilityCatalog.pluginIds;
  const beforeCapabilityPluginSet = new Set(beforeCapabilityPluginIds);
  const afterCapabilityPluginSet = new Set(afterCapabilityPluginIds);
  return {
    transactionId,
    changed: changes.length > 0,
    changedPaths: changes.map((change) => change.relativePath).sort(),
    mutationFootprint: {
      appUIModel: true,
      pluginConfig: false,
      generatedRegistry: true,
      sourceFiles: false,
      runtimeFiles: false,
      dependencies: false,
      workspaceInfrastructure: false,
    },
    appUIModel: { beforeHash, afterHash },
    diff: {
      plugins: changedKeys(mapInstances(beforeModel), mapInstances(afterModel)),
      layoutNodes: changedKeys(
        mapLayoutNodes(beforeModel.root),
        mapLayoutNodes(afterModel.root),
      ),
      slots: changedKeys(mapSlots(beforeModel), mapSlots(afterModel)),
      capabilityCatalog: {
        changed: catalogChanged,
        addedPluginIds: catalogChanged
          ? afterCapabilityPluginIds
              .filter((pluginId) => !beforeCapabilityPluginSet.has(pluginId))
              .sort()
          : [],
        removedPluginIds: catalogChanged
          ? beforeCapabilityPluginIds
              .filter((pluginId) => !afterCapabilityPluginSet.has(pluginId))
              .sort()
          : [],
      },
    },
    activeComposition: {
      selectedPluginIds: generation.activeComposition.selectedPluginIds,
      resolvedPluginIds: generation.activeComposition.resolvedPluginIds,
      headlessPluginIds: generation.activeComposition.headlessPluginIds,
    },
    warnings,
    snapshotToken: {
      appUIModelHash: afterHash,
      capabilityCatalogSourceHash: hash(generation.capabilityCatalog.source),
      capabilityCatalogRevision: generation.capabilityCatalog.revision,
    },
    ...(creatorAction === undefined
      ? {}
      : {
          creatorAction,
          actionId: creatorAction.actionId,
          actionKind: creatorAction.actionKind,
        }),
    ...(creatorAction === undefined || semanticComposition === undefined
      ? {}
      : {
          expectedRuntime: semanticComposition.expectedRuntime,
          ...(semanticComposition.expectedPlacement === undefined
            ? {}
            : { expectedPlacement: semanticComposition.expectedPlacement }),
          ...(semanticComposition.expectedGeometry === undefined
            ? {}
            : { expectedGeometry: semanticComposition.expectedGeometry }),
          ...(semanticComposition.expectedWorkspaceFill === undefined
            ? {}
            : { expectedWorkspaceFill: semanticComposition.expectedWorkspaceFill }),
        }),
    ...(semanticComposition === undefined ? {} : { semanticComposition }),
    ...(catalogChanged ? { compositionRevision } : {}),
  };
}

export async function mutateAppUIModel(
  projectRoot: string,
  rawInput: unknown,
  options: AppUITransactionTestOptions = {},
): Promise<AppUITransactionResult> {
  const input = appUITransactionInputSchema.parse(rawInput);
  return withProjectLock(projectRoot, () =>
    runTransaction(path.resolve(projectRoot), input, options),
  );
}
