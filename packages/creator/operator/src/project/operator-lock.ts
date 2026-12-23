import { randomUUID } from "node:crypto";
import { mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { atomicPurgeWrite } from "./plugin-purge-transaction";
import { readOptionalBuffer } from "./source-registry/lock";
import { AgentUISourceError, assertNoSymbolicLinkTraversal } from "./source-registry/path-policy";

const DIRECTORY = ".agent-ui/creator/control/operator-locks";
const PID_LOCK_PATHS = [
  ".agent-ui/creator/control/operator.lock",
  ".agentuicreator/control/operator.lock",
] as const;
interface Ticket { pid: number; token: string; number: number | null }
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}
async function retrySharing<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Pending deletion can also make a concurrent Windows open fail.
      // Retry only transient sharing errors; permanent failures still surface.
      if (process.platform !== "win32" || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "") || attempt >= 5) throw error;
      await delay(10 * (attempt + 1));
    }
  }
}
async function remove(file: string): Promise<void> {
  await retrySharing(() => unlink(file)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}
async function tickets(root: string, directory: string): Promise<Ticket[]> {
  const values: Ticket[] = [];
  for (const name of await readdir(path.join(root, directory))) {
    if (!/^\d+\.[0-9a-f-]{36}\.json$/.test(name)) continue; // Atomic-write temporary files are not tickets.
    const logical = `${directory}/${name}`;
    const file = path.join(root, directory, name);
    const source = await retrySharing(async () => {
      await assertNoSymbolicLinkTraversal(root, logical);
      return readOptionalBuffer(file);
    });
    if (!source) continue;
    const ticket = JSON.parse(source.toString()) as Ticket;
    if (!Number.isSafeInteger(ticket.pid) || ticket.pid <= 0 ||
        name !== `${ticket.pid}.${ticket.token}.json` ||
        (ticket.number !== null && (!Number.isSafeInteger(ticket.number) || ticket.number < 1))) {
      throw new Error("Invalid Operator ticket.");
    }
    // Unique paths are never reused. Concurrent stale cleanup cannot remove a
    // successor's lock; disappearance during cleanup is harmless.
    if (!alive(ticket.pid)) { await remove(file); continue; }
    values.push(ticket);
  }
  return values;
}

// Lamport bakery admission across processes. Each invocation exclusively owns
// one immutable identity/path, including during choosing, cancellation and exit.
// There is no shared unlink/replacement race and no dependency on Unix signals.
async function acquireTicketLock(
  root: string, directory: string, legacyPaths: readonly string[], waitMs: number, signal?: AbortSignal,
): Promise<() => Promise<void>> {
  signal?.throwIfAborted();
  await assertNoSymbolicLinkTraversal(root, directory);
  await mkdir(path.join(root, directory), { recursive: true });
  const deadline = performance.now() + waitMs;
  const own: Ticket = { pid: process.pid, token: randomUUID(), number: null };
  const file = path.join(root, directory, `${own.pid}.${own.token}.json`);
  const release = () => remove(file);
  await atomicPurgeWrite(file, Buffer.from(JSON.stringify(own)), true);
  try {
    own.number = 1 + Math.max(0, ...(await tickets(root, directory)).map(value => value.number ?? 0));
    await atomicPurgeWrite(file, Buffer.from(JSON.stringify(own)));
    for (;;) {
      // An older running Operator uses the former PID lock. Fail closed while
      // it is live. Dead legacy files are ignored, never reused or unlinked.
      let blockedByPidLock = false;
      for (const relativePath of legacyPaths) {
        await assertNoSymbolicLinkTraversal(root, relativePath);
        const legacy = await readOptionalBuffer(path.join(root, relativePath));
        const legacyPid = legacy ? Number(legacy.toString()) : null;
        if (legacyPid !== null && (!Number.isSafeInteger(legacyPid) || legacyPid <= 0)) throw new Error("Invalid Operator lock.");
        if (legacyPid !== null && alive(legacyPid)) blockedByPidLock = true;
      }
      const blocked = blockedByPidLock || (await tickets(root, directory)).some(value =>
        value.token !== own.token && (value.number === null || value.number < own.number! ||
          (value.number === own.number && value.token < own.token)));
      signal?.throwIfAborted();
      if (!blocked) return release;
      if (performance.now() >= deadline) throw new AgentUISourceError("OPERATOR_BUSY", "Another Host request is active; retry after it completes.");
      await delay(Math.min(25, Math.max(1, deadline - performance.now())));
    }
  } catch (error) {
    await release();
    throw error;
  }
}

export function acquireOperatorLock(root: string, { waitMs = 0, signal }: { waitMs?: number; signal?: AbortSignal } = {}) {
  return acquireTicketLock(root, DIRECTORY, PID_LOCK_PATHS, waitMs, signal);
}

/** Acquire only after confirmation. Always acquire workspace before the physical project. */
export async function acquireInstallationLock(root: string, scope: "workspace" | "frontend" | "backend", signal?: AbortSignal) {
  try {
    if (scope === "frontend") return await acquireOperatorLock(root, { waitMs: 10000, ...(signal && { signal }) });
    const directory = scope === "workspace" ? ".za38/local/locks" : ".za38/local/locks/backend";
    return await acquireTicketLock(root, directory, [], scope === "workspace" ? 10000 : 0, signal);
  } catch (cause) {
    if (!(cause instanceof AgentUISourceError) || cause.code !== "OPERATOR_BUSY") throw cause;
    throw new Error(scope === "backend" ? "BUSINESS_PLUGIN_BACKEND_BUSY" : "BUSINESS_PLUGIN_WORKSPACE_BUSY", { cause });
  }
}
