import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { backendName } from "./backend-plugin-process.js";
import { validateBusinessId } from "./plugin-archive.js";

const businessId = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const relative = z.string().min(1).refine(value => !value.includes("\\") && !path.win32.isAbsolute(value)
  && !value.includes(":") && value !== ".." && !value.startsWith("../") && !value.endsWith("/") && path.posix.normalize(value) === value);
const plugin = z.strictObject({
  pluginId: z.string().min(1),
  layoutStatus: z.enum(["placed", "notPlaced", "pendingManual"]),
  required: z.boolean(),
  files: z.array(relative),
  resources: z.array(relative),
  dependencies: z.array(z.strictObject({ name: z.string(), range: z.string() })),
  sharedFrom: z.string().regex(businessId).optional(),
});
const receipt = z.strictObject({ version: z.string().min(1), status: z.literal("installed") });
// Older P5 receipts remain readable but cannot establish a plugin identity or scope.
const backend = receipt.extend({
  plugin: z.strictObject({ scope: z.literal("project"), name: backendName, version: z.string().min(1) }).optional(),
});
const frontend = receipt.extend({ layout: relative, backendTarget: relative.optional(), plugins: z.array(plugin) });
const schema = z.strictObject({
  id: z.string().regex(businessId), frontend: z.record(relative, frontend), backend: z.record(relative, backend),
});
export type InstallationRecord = z.infer<typeof schema>;
export type InstalledFrontend = z.infer<typeof frontend>;

/** Use native paths for containment and portable keys for persisted target identities. */
export function targetKey(root: string, target: string, paths = path) {
  const key = paths.relative(root, target);
  if (paths.isAbsolute(key) || key === ".." || key.startsWith(".." + paths.sep) || Object.hasOwn(Object.prototype, key)) {
    throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  }
  const normalized = key.split(paths.sep).join("/") || ".";
  if (!relative.safeParse(normalized).success) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  return normalized;
}

export async function installationTarget(root: string, directory: string | undefined) {
  if (!directory) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  const project = path.resolve(root, directory);
  targetKey(root, project);
  const physical = await realpath(project).catch(() => undefined);
  if (!physical || !(await lstat(physical)).isDirectory()) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  const key = targetKey(await realpath(root), physical);
  return { key, project: path.resolve(root, key) };
}

async function optionalStat(file: string) {
  return lstat(file).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  });
}

async function recordDirectory(root: string, create = false, segments = [".za38", "plugins"]) {
  let folder = root;
  for (const name of segments) {
    folder = path.join(folder, name);
    if (create) await mkdir(folder, { recursive: true });
    const stat = await optionalStat(folder);
    if (stat && !stat.isDirectory()) throw new Error("BUSINESS_PLUGIN_RECORD_INVALID");
  }
  return folder;
}

/** Reads never initialize workspace metadata. Only confirmed successful targets are persisted. */
export async function installationRecords(root: string, id: string, includePeers: boolean) {
  validateBusinessId(id);
  const folder = await recordDirectory(root);
  const file = path.join(folder, id + ".json");
  async function load(name: string): Promise<InstallationRecord> {
    const target = path.join(folder, name + ".json");
    const info = await optionalStat(target);
    if (!info) return { id: name, frontend: {}, backend: {} };
    try {
      if (!info.isFile()) throw new Error(name);
      const result = schema.parse(JSON.parse(await readFile(target, "utf8")));
      if (result.id !== name) throw new Error(name);
      return result;
    } catch (cause) {
      throw new Error("BUSINESS_PLUGIN_RECORD_INVALID", { cause });
    }
  }
  async function peerFiles(): Promise<string[]> {
    if (!includePeers || !await optionalStat(folder)) return [];
    return (await readdir(folder)).filter(name => name.endsWith(".json") && name !== id + ".json").sort();
  }
  let current = await load(id);
  const initialPeerFiles = await peerFiles();
  const peers: InstallationRecord[] = [];
  for (const name of initialPeerFiles) {
    peers.push(await load(name.slice(0, -5)));
  }
  const unchanged = async () => {
    await recordDirectory(root);
    if (includePeers && !isDeepStrictEqual(await peerFiles(), initialPeerFiles)) {
      throw new Error("BUSINESS_PLUGIN_RECORD_CHANGED");
    }
    for (const snapshot of [current, ...peers]) {
      if (!isDeepStrictEqual(await load(snapshot.id), snapshot)) throw new Error("BUSINESS_PLUGIN_RECORD_CHANGED");
    }
  };
  return {
    get current() { return current; }, peers, unchanged,
    async save(next: InstallationRecord) {
      if (isDeepStrictEqual(next, current)) return;
      const value = schema.parse(next);
      await recordDirectory(root, true);
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
        await unchanged();
        await rename(temp, file);
        current = value;
        await unchanged();
      } finally {
        await rm(temp, { force: true });
      }
    },
  };
}

/** The lock and uncertain-write marker belong to the physical project, even across workspaces. */
export async function backendOperation(project: string, name: string) {
  const root = await realpath(project);
  const before = await lstat(root, { bigint: true });
  const lock = path.join(root, ".za38-plugin.lock");
  const progress = [".za38", "local", "installations"];
  const pending = path.join(await recordDirectory(root, false, progress), "project-" + backendName.parse(name).toLowerCase() + ".pending.json");
  async function checkTarget() {
    const actual = await realpath(project).catch(() => undefined);
    const now = actual && await lstat(actual, { bigint: true });
    if (actual !== root || !now || before.dev !== now.dev || before.ino !== now.ino || before.birthtimeNs !== now.birthtimeNs) {
      throw new Error("BUSINESS_PLUGIN_BACKEND_CHANGED");
    }
    await recordDirectory(root, false, progress);
  }
  async function checkPending() {
    if (await optionalStat(pending)) throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW", { cause: pending });
  }
  return {
    checkTarget,
    async preview() {
      await checkTarget();
      if (await optionalStat(lock)) throw new Error("BUSINESS_PLUGIN_BACKEND_BUSY", { cause: lock });
      await checkPending();
    },
    async locked(run: (mark: () => Promise<void>, clear: () => Promise<void>) => Promise<void>) {
      await checkTarget();
      const token = String(process.pid) + " " + randomUUID();
      try { await writeFile(lock, token, { flag: "wx" }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("BUSINESS_PLUGIN_BACKEND_BUSY", { cause: lock });
        throw error;
      }
      try {
        await checkTarget();
        await checkPending();
        await run(async () => {
          await checkTarget();
          await recordDirectory(root, true, progress);
          await writeFile(pending, JSON.stringify({ scope: "project", name, pid: process.pid }) + "\n", { flag: "wx" });
        }, async () => {
          await checkTarget();
          await rm(pending);
        });
      } finally {
        if (await readFile(lock, "utf8") === token) await rm(lock);
      }
    },
  };
}
