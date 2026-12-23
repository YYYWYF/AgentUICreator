import { acquireInstallationLock } from "@za38.03/agent-ui-creator/project/dev";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMap, parseDocument } from "yaml";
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
export const agentScope = z.string().min(1).refine(value => value === value.trim()
  && !/^[.-]|[. ]$|[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/u.test(value)
  && !/^(?:project|plugin|node_modules|__pycache__|venv|dist|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(value)
  && !Object.hasOwn(Object.prototype, value));
const receipt = z.strictObject({ version: z.string().min(1), status: z.literal("installed") });
// Older P5 receipts remain readable but cannot establish a plugin identity or scope.
const backend = receipt.extend({
  plugin: z.strictObject({ scope: z.literal("project"), name: backendName, version: z.string().min(1) }).optional(),
});
const privateReceipt = receipt.extend({
  plugin: z.strictObject({ scope: z.literal("agent"), name: backendName, version: z.string().min(1) }),
});
export type PrivateReceipts = Record<string, z.infer<typeof privateReceipt>>;
export const frontend = receipt.extend({
  layout: relative, backendTarget: relative.optional(), backendAgents: z.array(agentScope).min(1).optional(), plugins: z.array(plugin),
});
const schema = z.strictObject({
  privateBackend: z.record(relative, z.record(agentScope, privateReceipt)).optional(),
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

const progress = [".za38", "local", "installations"];

/** Compare again inside the owning lock before changing a pending task. */
export async function progressFile(root: string, name: string) {
  const file = path.join(await recordDirectory(root, false, progress), name + ".pending.json");
  async function read(target = file) {
    await recordDirectory(root, false, progress);
    const stat = await optionalStat(target);
    if (!stat) return;
    if (!stat.isFile()) throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED", { cause: target });
    return readFile(target, "utf8");
  }
  const temporary = (token: string) => file + "." + z.string().uuid().parse(token) + ".tmp";
  let source = await read();
  async function unchanged() {
    if (await read() !== source) throw new Error("BUSINESS_PLUGIN_RECORD_CHANGED");
  }
  return {
    file, source, unchanged,
    async draft(token: string) {
      const temp = temporary(token);
      const text = await read(temp);
      if (text === undefined) return;
      return { text, async clear() {
        await unchanged();
        if (await read(temp) !== text) throw new Error("BUSINESS_PLUGIN_RECORD_CHANGED");
        await rm(temp);
      } };
    },
    async write(data: unknown, token?: string) {
      await recordDirectory(root, true, progress);
      const temp = temporary(token ?? randomUUID());
      const next = JSON.stringify(data) + "\n";
      const handle = await open(temp, "wx", 0o600);
      try {
        try { await handle.writeFile(next); }
        finally { await handle.close(); }
        await unchanged();
        await rename(temp, file);
        source = next;
        await unchanged();
      } finally { await rm(temp, { force: true }); }
    },
    async clear() {
      await unchanged();
      await rm(file);
      source = undefined;
    },
  };
}

export async function pathIdentity(file: string) {
  const info = await lstat(file, { bigint: true });
  return [info.dev, info.ino, info.birthtimeNs].join("-");
}

/** Serialize by physical backend even when callers have different workspace roots. */
export async function backendGuard(project: string, workspace: string, name: string, scope: "project" | "private") {
  const root = await realpath(project);
  const identity = {
    project: await pathIdentity(root), workspace: await pathIdentity(await realpath(workspace)),
  };
  const task = await progressFile(root, scope + "-" + backendName.parse(name).toLowerCase());
  const lock = path.join(root, ".za38-plugin.lock");
  async function checkTarget() {
    if (await realpath(project).catch(() => undefined) !== root || await pathIdentity(root) !== identity.project
      || await pathIdentity(await realpath(workspace)) !== identity.workspace) throw new Error("BUSINESS_PLUGIN_BACKEND_CHANGED");
    if (await optionalStat(lock)) throw new Error("BUSINESS_PLUGIN_BACKEND_BUSY", { cause: lock });
    await task.unchanged();
  }
  async function locked<T>(run: () => Promise<T>) {
    const release = await acquireInstallationLock(root, "backend");
    try { await checkTarget(); return await run(); }
    finally { await release(); }
  }
  return { identity, task, checkTarget, locked, root };
}

export async function assertNotActiveBackendPid(root: string, pid: unknown) {
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return;
  const folder = await recordDirectory(root, false, [".za38", "local", "locks", "backend"]);
  if (await optionalStat(folder) && (await readdir(folder)).some(name => name.startsWith(pid + "."))) {
    let running = false;
    try { process.kill(pid, 0); running = true; }
    catch (error: unknown) { running = (error as NodeJS.ErrnoException).code === "EPERM"; }
    if (running) throw new Error("BUSINESS_PLUGIN_BACKEND_BUSY", { cause: folder });
  }
}

export async function backendOperation(
  project: string, workspace: string, business: { id: string; version: string; key: string },
  plugin: NonNullable<InstallationRecord["backend"][string]["plugin"]>, digest: string,
) {
  const guard = await backendGuard(project, workspace, plugin.name, "project");
  const { root, task, checkTarget } = guard;
  const identity = { ...business, plugin, digest, ...guard.identity };
  const confirmed = { identity, phase: "confirmed" };
  // A portable receipt can outlive the plugin directory. Verify its local identity without Python.
  async function checkInstalled() {
    const parent = path.join(root, "plugin");
    const folder = path.join(parent, plugin.name);
    const file = path.join(folder, "plugin.yaml");
    const review = () => new Error("BUSINESS_PLUGIN_BACKEND_REVIEW", { cause: file });
    if (!(await optionalStat(parent))?.isDirectory() || !(await optionalStat(folder))?.isDirectory()
      || !(await optionalStat(file))?.isFile()) throw review();
    const text = await readFile(file, "utf8").catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") throw review();
      throw error;
    });
    const document = parseDocument(text, { uniqueKeys: true });
    if (document.errors.length || !isMap(document.contents) || document.get("schema_version") !== 1
      || document.get("name") !== plugin.name || document.get("version") !== plugin.version) throw review();
  }
  return {
    checkTarget, checkInstalled,
    async preview() {
      await checkTarget();
      if (task.source === undefined) return false;
      try {
        const value: unknown = JSON.parse(task.source);
        if (isDeepStrictEqual(value, confirmed)) return true;
        if (value && typeof value === "object" && "pid" in value) {
          await assertNotActiveBackendPid(root, value.pid);
        }
      } catch (error) {
        if (error instanceof Error && error.message === "BUSINESS_PLUGIN_BACKEND_BUSY") throw error;
      }
      throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW", { cause: task.file });
    },
    async locked(run: (actions: {
      start(): Promise<void>; confirm(): Promise<void>; clear(): Promise<void>;
      partial(results: string[], failures: string[]): Promise<void>;
    }) => Promise<void>) {
      return guard.locked(() => run({
        start: () => task.write({ identity, phase: "running", pid: process.pid }),
        confirm: () => task.write(confirmed),
        partial: (results, failures) => task.write({ identity, phase: "partial", results, failures }),
        clear: async () => { await checkTarget(); await task.clear(); },
      }));
    },
  };
}
