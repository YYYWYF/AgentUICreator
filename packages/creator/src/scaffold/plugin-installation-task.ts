import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  acquireInstallationLock, businessProjectState, recoverBusinessTransaction, reconcileBusinessWrites,
  type planBusinessBundleInstall,
} from "@za38.03/agent-ui-creator/project/dev";
import { z } from "zod";
import type { readBusinessPluginArchive } from "./plugin-archive.js";
import { frontend, pathIdentity, progressFile, targetKey, type InstalledFrontend, type InstallationRecord } from "./plugin-installation-record.js";

type Plan = Awaited<ReturnType<typeof planBusinessBundleInstall>>;
type Archive = ReturnType<typeof readBusinessPluginArchive>;
const outputs = z.record(z.string(), z.string().nullable());
const selection = z.strictObject({
  select: z.string(), "install-only": z.boolean(), placement: z.string().optional(), restore: z.string().optional(),
});
const taskSchema = z.strictObject({
  id: z.string(), key: z.string(), project: z.string(), selection,
  previous: frontend.nullable(), record: frontend,
  phase: z.enum(["dependencies", "sources", "prepared", "committed"]),
  sourceDraft: z.string().uuid().optional(),
  before: outputs, after: outputs.optional(), transactionId: z.string().uuid().nullable().optional(),
  backup: outputs.optional(), created: z.array(z.strictObject({
    relative: z.string(), identity: z.string(), stagingToken: z.string().uuid().optional(),
  })),
});
type Task = z.infer<typeof taskSchema>;
export type InstallationCheckpoint = (phase: "dependencies" | "sources" | "prepared" | "committed" | "cleanup") => Promise<void>;

function requireReview(file: string): never {
  throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED", { cause: file });
}

/** A draft proves only the staging name. The final name was not published before the journal rename. */
async function interruptedPublication(file: Awaited<ReturnType<typeof progressFile>>, pending: Task) {
  if (pending.phase !== "sources" || !pending.sourceDraft) return;
  const draft = await file.draft(pending.sourceDraft);
  if (!draft) return;
  let next: Task;
  try { next = taskSchema.parse(JSON.parse(draft.text)); }
  catch { requireReview(file.file); }
  const item = next.created.pop();
  const prior = structuredClone(pending);
  const last = prior.created.at(-1);
  if (last) delete last.stagingToken;
  if (!item?.stagingToken || !isDeepStrictEqual(next, prior)) requireReview(file.file);
  return { item: { ...item, stagingOnly: true }, clear: draft.clear };
}

/** No lock spans an interactive prompt. Use the physical project after taking the workspace ticket. */
export async function withInstallationLock<T>(root: string, scope: "workspace" | "frontend", signal: AbortSignal | undefined, run: () => Promise<T>) {
  const release = await acquireInstallationLock(await realpath(root), scope, signal);
  try { signal?.throwIfAborted(); return await run(); }
  finally { await release(); }
}

async function packageState(root: string, project: string) {
  const files: Record<string, string | null> = {};
  for (let dir = path.resolve(project); ; dir = path.dirname(dir)) {
    const key = targetKey(path.resolve(root), dir);
    for (const name of ["package.json", "pnpm-lock.yaml", "yarn.lock", "package-lock.json", "npm-shrinkwrap.json", "bun.lock", "bun.lockb"]) {
      const file = path.join(dir, name);
      const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      });
      if (stat && !stat.isFile()) requireReview(file);
      files[path.posix.join(key, name)] = stat ? await readFile(file, "base64") : null;
    }
    if (key === ".") return files;
  }
}

/** Local progress is scoped to one physical frontend and never shipped in the portable record. */
export async function frontendTask(root: string, target: { key: string; project: string }, archive: Archive, records: InstallationRecord[]) {
  const { project, key } = target;
  const { id, version } = archive.metadata;
  const previous = records[0]!.frontend[key] ?? null;
  const identity = await pathIdentity(project);
  const file = await progressFile(root, "frontend-" + createHash("sha256").update(key).digest("hex").slice(0, 16));
  let pending: Task | undefined;
  if (file.source !== undefined) {
    try { pending = taskSchema.parse(JSON.parse(file.source)); }
    catch { requireReview(file.file); }
    if (pending.id !== id || pending.record.version !== version || pending.key !== key || pending.project !== identity
      || (!isDeepStrictEqual(pending.previous, previous) && !isDeepStrictEqual(pending.record, previous))) requireReview(file.file);
  }
  const snapshot = pending && await businessProjectState(project);
  let packages = await packageState(root, project);
  const verify = async () => {
    await file.unchanged();
    if (identity !== await pathIdentity(project) || !isDeepStrictEqual(packages, await packageState(root, project))) {
      throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
    }
  };
  async function cleanup() {
    try { await file.clear(); }
    catch { throw new Error("BUSINESS_PLUGIN_CLEANUP_PENDING", { cause: file.file }); }
  }
  return {
    pending, progressPath: file.file, verify, cleanup,
    async recover() {
      await verify();
      if (!pending || !snapshot || !isDeepStrictEqual(snapshot, await businessProjectState(project))) requireReview(file.file);
      if (pending.phase === "committed" && isDeepStrictEqual(previous, pending.record)) {
        await cleanup();
        return "cleaned";
      }
      const selected = archive.plugins.filter(item => pending.record.plugins.some(plugin => plugin.pluginId === item.id));
      const resources = new Map(selected.flatMap(item => (item.resources ?? []).map(key => [key, archive.resources.get(key)!] as const)));
      const owned = records.flatMap(record => record.frontend[key]?.plugins.flatMap(item => [...item.files, ...item.resources]) ?? []);
      const draft = await interruptedPublication(file, pending);
      const created = draft ? [...pending.created, draft.item] : pending.created;
      const reconcile = (action: "verify" | "undo") =>
        reconcileBusinessWrites(project, id, selected.map(item => item.source), resources, created, owned, action);
      if (selected.length !== pending.record.plugins.length || archive.plugins.some(item =>
        (item.required || selected.includes(item)) && !pending.record.plugins.some(plugin =>
          plugin.pluginId === item.id && item.required === plugin.required))) requireReview(file.file);
      if (snapshot.journal !== null) {
        await reconcile("verify");
        if (pending.phase !== "prepared" || !pending.transactionId || !pending.after) requireReview(file.file);
        await recoverBusinessTransaction(project, pending.transactionId, pending.after);
      }
      const actual = await businessProjectState(project);
      if (actual.journal !== null) requireReview(file.file);
      if (pending.after && isDeepStrictEqual(actual.outputs, pending.after)) {
        if (pending.phase !== "prepared" && pending.phase !== "committed") requireReview(file.file);
        return "committed";
      }
      if (pending.phase === "committed" || (pending.created.length && !isDeepStrictEqual(actual.outputs, pending.before))) requireReview(file.file);
      if (created.length) await reconcile("undo");
      await draft?.clear();
      // A fresh preview inspects real installed versions and lockfiles. Never restore node_modules or replay scripts here.
      await file.clear();
      return "preview";
    },
    async apply(
      plan: Plan, record: InstalledFrontend, choices: z.infer<typeof selection>, revalidate: () => Promise<void>,
      save: () => Promise<void>, checkpoint?: InstallationCheckpoint, runner?: Parameters<Plan["apply"]>[0],
    ) {
      await verify();
      await plan.checkPreview();
      const state: Task = {
        id, key, project: identity, previous, record, selection: choices, phase: "dependencies",
        before: plan.initial, created: [], ...(plan.npm.changes && { backup: packages }),
      };
      await file.write(state);
      const check = async () => { await verify(); await revalidate(); };
      await check();
      const resolved = await plan.apply(runner, {
        async dependencies() {
          if (plan.npm.changes) packages = await packageState(root, project);
          await check();
          state.phase = "sources";
          state.sourceDraft = randomUUID();
          await file.write(state);
          await checkpoint?.("dependencies");
        },
        async created(relative, staged) {
          const identity = await pathIdentity(staged?.file ?? path.join(project, relative));
          state.created.push({ relative, identity, ...(staged && { stagingToken: staged.token }) });
          await file.write(state, staged && state.sourceDraft);
        },
        async published() {
          // Only the current file can still have a staging name after an interruption.
          delete state.created.at(-1)!.stagingToken;
          await checkpoint?.("sources");
        },
        verify: check,
        async prepared(transactionId, changes) {
          state.phase = "prepared";
          state.transactionId = transactionId;
          state.after = { ...state.before };
          for (const change of changes) state.after[change.relativePath] = change.after;
          await file.write(state);
          await checkpoint?.("prepared");
        },
      });
      state.after ??= state.before;
      const verifyCommit = async () => {
        await check();
        if (!isDeepStrictEqual(await businessProjectState(project), { outputs: state.after, journal: null })) requireReview(file.file);
      };
      await verifyCommit();
      state.phase = "committed";
      await file.write(state);
      await checkpoint?.("committed");
      await verifyCommit();
      await save();
      await checkpoint?.("cleanup");
      await cleanup();
      return resolved;
    },
  };
}
