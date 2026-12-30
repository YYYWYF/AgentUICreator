import { rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { buildLayoutRefIndex } from "../framework/contracts/app-ui-model";
import { acquireOperatorLock } from "./operator-lock";
import { commitPluginOperations, inspectPluginComposition, nextPluginInstanceId, planAgentUIPluginRegistry } from "./plugin-commands";
import { ensurePluginApplication } from "./plugin-application";
import { preparePluginEnablement } from "./plugin-enablement";
import { resourcePaths } from "./optional-resource-paths";
import { checkYstEligibility } from "./yst-eligibility";
import { planYstHost } from "./yst-host";
import { type AppUIOperation } from "./app-ui-operations";
import { type CreatorFileState, creatorContentHash, readCreatorFileState, removeCreatorFile,
  replaceCreatorFileAtomically, resolveCreatorProjectFile } from "./creator-file-state";

const login = "yst-login";
const account = "auth-account";
export interface YstLoginOptions { account?: boolean }
export interface YstLoginPlan {
  status: "ready" | "already_current";
  hash: string;
  account: "add" | "existing" | "omit";
  includeAccount: boolean;
  sidebarAvailable: boolean;
  create: string[];
  applicationPlugins: string[];
  edits: { file: string; diff: string[] }[];
}

/** Attach a run receipt without making project operations depend on a model or a session. */
export interface YstLoginObserver {
  before(files: string[]): Promise<void>;
  after(files: string[]): Promise<void>;
  host(file: string, written: CreatorFileState): Promise<void>;
  restored(file: string, state: CreatorFileState): Promise<void>;
  conflict(file: string, expected: CreatorFileState): void;
  removedDirectory(dir: string): void;
}

async function prepare(root: string, options: YstLoginOptions, initializing = false) {
  await checkYstEligibility(root, login);
  const state = await inspectPluginComposition(root);
  const { config } = await resourcePaths(root);
  const source = config.agentUI.sourceRoot;
  const providers = state.locations.filter(item => item.plugin.pluginId === login);
  if (providers.length > 1 || providers.some(item => item.target.type !== "application" || item.plugin.enabled === false))
    throw new Error("YST_INSTANCE_REVIEW_REQUIRED");
  const accounts = state.locations.filter(item => item.plugin.pluginId === account);
  if (options.account && (accounts.length > 1 || accounts.some(item => item.plugin.enabled === false)))
    throw new Error("YST_ACCOUNT_REVIEW_REQUIRED");
  const sidebar = state.model.root.type === "row" ? state.model.root.children[0] : undefined;
  const column = sidebar?.type === "panel" ? sidebar.child : undefined;
  const bottom = column?.type === "column" ? column.children.at(-1) : undefined;
  const lists = state.locations.filter(item => item.plugin.pluginId === "conversation-thread-list");
  const target = lists.length === 1 ? lists[0]?.target : undefined;
  const anchor = target?.type === "layout_slot" && target.slotNode === bottom && bottom.plugins.length === 1
    ? buildLayoutRefIndex(state.model.root).byPath.get(target.slotPath) : undefined;
  const addAccount = Boolean(options.account && !accounts.length);
  if (addAccount && !anchor) throw new Error("YST_ACCOUNT_PLACEMENT_REQUIRED");
  const operations: AppUIOperation[] = [];
  const plugin = (pluginId: string) => ({ id: nextPluginInstanceId(pluginId, state.locations), pluginId, enabled: true });
  if (!providers.length) operations.push({ type: "insert_plugin", plugin: plugin(login), target: { type: "application" } });
  if (addAccount && anchor) operations.push({ type: "insert_layout_relative", anchorRef: anchor, direction: "below",
    size: "max-content", node: { type: "slot", plugins: [plugin(account)] } });
  const changes = await planYstHost(root);
  const preparations = [];
  for (const id of options.account ? [login, account] : [login]) {
    if (initializing) {
      const preview = await ensurePluginApplication(root, id, undefined, { preview: true, repair: true });
      preparations.push({ pluginId: id, files: preview.createdPaths, stateHash: "" });
    } else {
      const result = await preparePluginEnablement(root, id);
      if (result.packages.length) throw new Error("PLUGIN_ENABLEMENT_DEPENDENCIES_REQUIRED: " + result.packages.map(p => p.name).join(", "));
      preparations.push(result);
    }
  }
  const create = [...new Set(preparations.flatMap(item => item.files))];
  for (const [file, required] of [
    ["auth/session.ts", "YstUser"], ["auth/session.ts", "connected"], ["hooks/useAuthSession.ts", "beginLogin"],
    ["auth/yst-client.ts", "acquireYstSession"], ["auth/bootstrap-callback.ts", "consumeCallback"],
    ["auth/bootstrap-callback.ts", "returnQuery"], ["hooks/useYstUser.ts", "useYstUser"],
  ] as const) {
    const name = source + "/services/" + file;
    const service = await readCreatorFileState(root, name);
    if (!create.includes(name) && !service.content?.includes(required)) throw new Error("YST_MERGE_EXISTING_SERVICE: " + name);
  }
  const inputs = await Promise.all(["index.html", "src/backend-connection.json", "src/main.tsx", "src/AgentMount.tsx",
    "vite.config.ts", source + "/plugins/conversation-data-source/definition.ts", source + "/services/conversations/data-source.ts",
    source + "/plugins/registry.generated.ts", source + "/composition-revision.generated.json"].map(file => readCreatorFileState(root, file)));
  const hash = creatorContentHash(JSON.stringify([preparations, state.source, operations, inputs.map(s => s.hash)]));
  const plan: YstLoginPlan = {
    status: create.length || operations.length || changes.length ? "ready" : "already_current",
    hash, create, includeAccount: Boolean(options.account), sidebarAvailable: Boolean(anchor), account: accounts.length ? "existing" : addAccount ? "add" : "omit",
    applicationPlugins: providers.length ? [] : [login], edits: changes.map(({ file, diff }) => ({ file, diff })),
  };
  return { plan, preparations, changes, operations, state, source };
}

/** Preview against the target's installed catalog. No package installation or writes. */
export async function planYstLogin(root: string, options: YstLoginOptions = {}): Promise<YstLoginPlan> {
  return (await prepare(root, options)).plan;
}

/** Diagnose unsupported or customized Hosts without changing project files. */
export async function inspectYstLogin(root: string, options: YstLoginOptions = {}) {
  try { return await planYstLogin(root, options); }
  catch (error) {
    if (!(error instanceof Error) || !/^(YST_|PLUGIN_)/u.test(error.message)) throw error;
    return { status: "blocked" as const, reason: error.message };
  }
}

/** Static checks only. The application still needs a configured authentication backend. */
export async function verifyYstLogin(root: string, options: YstLoginOptions = {}) {
  const result = await inspectYstLogin(root, options);
  if (result.status !== "already_current") return { ...result, verified: false };
  const registry = await planAgentUIPluginRegistry(root, (await inspectPluginComposition(root)).source);
  return { ...result, verified: registry.before === registry.after };
}

interface ApplyOptions { signal?: AbortSignal; observer?: YstLoginObserver }
/** Recompute all edits under the project lock. Never execute caller-provided paths or text. */
export async function applyYstLogin(root: string, confirmed: YstLoginPlan, options: ApplyOptions = {}) {
  const release = await acquireOperatorLock(root, options.signal ? { signal: options.signal } : {});
  try {
    const current = await prepare(root, { account: confirmed.includeAccount });
    if (current.plan.hash !== confirmed.hash) throw new Error("YST_PLAN_STALE");
    return await writePlan(root, current, options);
  } finally { await release(); }
}

/** Only for the new, exclusively created scaffold before its first dependency install. */
export async function initializeYstLogin(root: string, options: YstLoginOptions) {
  return writePlan(root, await prepare(root, options, true), {});
}

async function writePlan(root: string, current: Awaited<ReturnType<typeof prepare>>, { signal, observer }: ApplyOptions) {
  const { plan, changes, preparations, operations, state } = current;
  const journal = new Map<string, { before: CreatorFileState; written: CreatorFileState }>();
  const directories = new Set<string>();
  const snapshot = async (files: string[]) => {
    signal?.throwIfAborted();
    const before = new Map<string, CreatorFileState>();
    for (const file of files) {
      before.set(file, await readCreatorFileState(root, file));
      for (let dir = path.posix.dirname(file); dir !== "."; dir = path.posix.dirname(dir)) {
        try { await stat(resolveCreatorProjectFile(root, dir).absolutePath); break; }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          directories.add(dir);
        }
      }
    }
    await observer?.before(files);
    signal?.throwIfAborted();
    return before;
  };
  const check = async () => {
    for (const [file, { written }] of journal) {
      if ((await readCreatorFileState(root, file)).hash !== written.hash) throw new Error("YST_FILE_CHANGED: " + file);
    }
    signal?.throwIfAborted();
  };
  const edit = async ({ file, before, text }: typeof changes[number]) => {
    await snapshot([file]);
    await replaceCreatorFileAtomically(root, file, text, before, signal);
    const written = { exists: true, hash: creatorContentHash(text), content: text };
    journal.set(file, { before, written });
    await observer?.host(file, written);
  };
  try {
    // Vite must start restarting before the first module update requests a reload.
    const proxy = changes.find(item => item.file === "vite.config.ts");
    if (proxy) await edit(proxy);
    for (const item of preparations) {
      const files = item.files.filter(file => !journal.has(file));
      if (!files.length) continue;
      const before = await snapshot(files);
      if ([...before.values()].some(s => s.exists)) throw new Error("YST_PLAN_STALE");
      const applied = await ensurePluginApplication(root, item.pluginId, undefined, { repair: true, expectedFiles: files });
      for (const file of applied.createdPaths) {
        journal.set(file, { before: before.get(file)!, written: { exists: true, hash: applied.createdHashes![file]! } });
      }
      await observer?.after(applied.createdPaths);
      await check();
    }
    for (const change of changes) if (change !== proxy) await edit(change);
    await check();
    if (operations.length) {
      if ((await readCreatorFileState(root, state.relative)).hash !== creatorContentHash(state.source)) throw new Error("PLUGIN_COMMAND_STALE");
      const before = new Map<string, CreatorFileState>();
      const writes = new Map<string, CreatorFileState>();
      const result = await commitPluginOperations(root, state.source, operations, {
        onPrepared: async (_, edits) => {
          for (const [file, previous] of await snapshot(edits.map(e => e.relativePath))) before.set(file, previous);
          for (const e of edits) writes.set(e.relativePath, { exists: true, content: e.after, hash: creatorContentHash(e.after) });
        },
        beforeCommit: check,
      });
      for (const file of result.changedPaths) journal.set(file, { before: before.get(file)!, written: writes.get(file)! });
      await observer?.after(result.changedPaths);
      await check();
    }
    return { changedPaths: [...journal.keys()], changed: journal.size > 0 };
  } catch (error) {
    const conflicts: string[] = [];
    for (const [file, { before, written }] of [...journal].reverse()) {
      try {
        if (!before.exists) await removeCreatorFile(root, file, written);
        else if (before.content !== undefined) await replaceCreatorFileAtomically(root, file, before.content, written);
        else throw new Error("CREATOR_TRANSACTION_CONTENT_UNAVAILABLE");
        await observer?.restored(file, before);
      } catch {
        observer?.conflict(file, written);
        conflicts.push(file);
      }
    }
    for (const dir of [...directories].sort((a, b) => b.length - a.length)) {
      try { await rmdir(resolveCreatorProjectFile(root, dir).absolutePath); observer?.removedDirectory(dir); }
      catch (failure) {
        if (!["ENOTEMPTY", "ENOENT", "EEXIST"].includes((failure as NodeJS.ErrnoException).code ?? "")) conflicts.push(dir);
      }
    }
    if (conflicts.length) throw Object.assign(new Error("CREATOR_RUN_FILE_CHANGED_EXTERNALLY: " + conflicts.join(", "), { cause: error }),
      { code: "CREATOR_RUN_FILE_CHANGED_EXTERNALLY", conflicts });
    throw error;
  }
}
