import { lstat, readdir, stat as followStat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { extractBackendOutcome, formatInteractiveBackendPreview, inspectBackendInstall, type BackendInstallOutcome } from "./backend-plugin-adapter.js";
import { diagnostic, PluginProcessError, sameAbsolutePath, verifiedRetryScopes, type PluginResponse } from "./backend-plugin-process.js";
import { backendAssetDirectories } from "./backend-plugin-source.js";
import { agentScope, assertNotActiveBackendPid, backendGuard, pathIdentity, type PrivateReceipts } from "./plugin-installation-record.js";
import type { BackendArchive } from "./plugin-archive.js";

type Request = { agent: string } | { all: true };
type Business = { id: string; version: string; key: string };
type Context = Parameters<typeof inspectBackendInstall>[2] & { root: string };
const ignoredRootDirectories = new Set(["plugin", "node_modules", "venv", "__pycache__", "dist"]);
const progress = z.strictObject({
  identity: z.unknown(), request: z.union([z.strictObject({ agent: agentScope }), z.strictObject({ all: z.literal(true) })]),
  targets: z.record(agentScope, z.string()),
  successes: z.array(agentScope), running: z.array(agentScope), backups: z.array(z.string()),
  pid: z.number().int().positive().optional(),
  failures: z.array(z.strictObject({ scope: agentScope, code: z.string(), message: z.string(), exit_code: z.number().int() })),
});
type Progress = z.infer<typeof progress>;

function review(cause: string): never { throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW", { cause }); }
function changed(): never { throw new Error("BUSINESS_PLUGIN_BACKEND_CHANGED"); }

async function stat(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

/** List reports installed plugins only. Discover candidate direct children without following links. */
async function inventory(root: string, request: Request, known: Set<string>) {
  const candidates: { scope: string; identity: string }[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const scope = entry.name;
    if ("agent" in request && request.agent !== scope) continue;
    if (scope.startsWith(".")) continue;
    const ignored = ignoredRootDirectories.has(scope);
    if (entry.isSymbolicLink()) {
      if ("agent" in request || known.has(scope)) review(scope);
      if (ignored) continue;
      const resolved = await followStat(path.join(root, scope)).catch(() => undefined);
      if (!resolved || resolved.isDirectory()) review(scope);
      continue;
    }
    if (!entry.isDirectory() || ignored) continue;
    const folder = path.join(root, scope);
    if ("all" in request && !known.has(scope)) {
      const children = await readdir(folder, { withFileTypes: true });
      if (!children.some(item => (item.isFile() && item.name === "config.yaml")
        || (item.isDirectory() && backendAssetDirectories.has(item.name)))) continue;
    }
    if (!agentScope.safeParse(scope).success) review(scope);
    candidates.push({ scope, identity: await pathIdentity(folder) });
  }
  if (!candidates.length) throw new Error("BUSINESS_PLUGIN_AGENT_REQUIRED", {
    cause: "agent" in request ? "agent_not_found " + request.agent : "no_agents",
  });
  const portable = new Set(candidates.map(item => item.scope.normalize("NFC").toLowerCase()));
  if (portable.size !== candidates.length) review(root);
  return candidates.sort((a, b) => a.scope < b.scope ? -1 : a.scope === b.scope ? 0 : 1);
}

async function backupState(root: string) {
  const folder = path.join(root, ".za38-plugin-backups");
  const info = await stat(folder);
  if (!info) return [];
  if (!info.isDirectory()) review(folder);
  return (await readdir(folder)).sort();
}

/** Derive the Agent from its exact native destination, even when a receipt omits scope. */
export function privateReceiptScope(
  root: string, scopes: readonly string[], name: string, item: { target: string; scope?: string | undefined }, paths = path,
) {
  const scope = scopes.find(candidate => sameAbsolutePath(item.target, paths.join(root, candidate, "plugin", name), paths));
  if (!scope || (item.scope !== undefined && item.scope !== scope)) throw new PluginProcessError(true, "receipt_mismatch", "install");
  return scope;
}

function reconcileReceipts(
  request: { root: string; scopes: string[]; name: string; version: string; file: string; digest: string },
  response: PluginResponse<"installAgent" | "installAll">, state: Progress,
) {
  const { root, scopes, name, version, file, digest } = request;
  const mismatch = () => new PluginProcessError(true, "receipt_mismatch", "install");
  const validate = (item: { name: string; version: string; source: string; archive_sha256?: string | undefined }) => {
    if (item.name !== name || item.version !== version || !sameAbsolutePath(item.source, file)
      || (item.archive_sha256 !== undefined && item.archive_sha256 !== digest)) throw mismatch();
  };
  validate(response);
  const results = "target" in response ? [response] : response.results;
  const seen = new Set<string>();
  for (const item of results) {
    validate(item);
    const scope = privateReceiptScope(root, scopes, name, item);
    if (seen.has(scope)) throw mismatch();
    seen.add(scope);
  }
  const successes = [...seen];
  const failures = response.failures ?? [];
  for (const { scope } of failures) {
    if (!scopes.includes(scope) || seen.has(scope)) throw mismatch();
    seen.add(scope);
  }
  state.successes.push(...successes);
  state.failures = [...state.failures.filter(item => !seen.has(item.scope)), ...failures.map(item => ({
    ...item, code: diagnostic(item.code), message: diagnostic(item.message),
  }))];
  state.running = scopes.filter(scope => !seen.has(scope));
  if (!state.running.length) delete state.pid;
  return results;
}

/** A batch is admitted only on the first attempt. Every subsequent write targets one verified scope. */
export async function planPrivateInstall(
  archive: BackendArchive, project: string, request: Request, business: Business, prior: PrivateReceipts,
  dependencies: Context, signal: AbortSignal,
) {
  const { messages } = dependencies;
  const { root, executable, run, inspect, plugin, stage, list, installed, preview, report, showList } =
    await inspectBackendInstall(archive, project, dependencies, signal);
  const { name, version } = plugin;
  const guard = await backendGuard(project, dependencies.root, name, "private");
  const { task } = guard;
  const identity = { ...business, ...guard.identity, name, version, digest: inspect.archive_sha256 };
  const target = (scope: string) => path.join(root, scope, "plugin", name);
  const backups = await backupState(root);
  let state: Progress = { identity, request, targets: {}, successes: [], failures: [], running: [], backups };
  if (task.source !== undefined) {
    try { state = progress.parse(JSON.parse(task.source)); }
    catch { review(task.file); }
    if (state.running.length) {
      await assertNotActiveBackendPid(root, state.pid);
      showList(installed);
      review(task.file + "    " + state.running.join(", "));
    }
    if (!isDeepStrictEqual(state.identity, identity) || !isDeepStrictEqual(state.request, request)
      || (state.failures.length && !isDeepStrictEqual(backups, state.backups))) review(task.file);
    preview.push(messages.pluginResume, ...state.failures.map(item => [item.scope, item.code, item.exit_code, item.message].join(" ")));
  }
  const known = new Set([...Object.keys(prior), ...state.successes, ...state.failures.map(item => item.scope),
    ...installed.plugins.filter(item => item.scope !== "project").map(item => item.scope)]);
  const initial = await inventory(root, request, known);
  const agents = initial.map(item => item.scope);
  const identities = Object.fromEntries(initial.map(item => [item.scope, item.identity]));
  if (Object.entries(state.targets).some(([scope, id]) => identities[scope] !== id)) review(task.file);
  state.targets = identities;
  if ([...state.successes, ...state.failures.map(item => item.scope)].some(scope => !agents.includes(scope))) review(task.file);
  if ("all" in request && Object.keys(prior).some(scope => !agents.includes(scope))) review(project);
  const receipt = { version: business.version, status: "installed" as const, plugin: { name, version, scope: "agent" as const } };
  const completed = new Set(state.successes);
  const absent = new Set<string>();
  async function checkScope(scope: string, entries: PluginResponse<"list">) {
    const folder = target(scope);
    const parent = await stat(path.dirname(folder));
    if (parent && !parent.isDirectory()) review(folder);
    const actual = await stat(folder);
    const matches = entries.plugins.filter(item => sameAbsolutePath(item.path, folder)
      || (item.scope === scope && (item.name === name || item.dir_name === name)));
    if (prior[scope] || completed.has(scope)) {
      const [item] = matches;
      if ((prior[scope] && !isDeepStrictEqual(prior[scope], receipt)) || matches.length !== 1
        || !actual?.isDirectory() || !item?.valid || item.scope !== scope || item.name !== name
        || item.version !== version || item.dir_name !== name || !sameAbsolutePath(item.path, folder)) review(folder);
    } else if (actual || matches.length) {
      throw new Error("BUSINESS_PLUGIN_BACKEND_CONFLICT", { cause: folder });
    }
  }
  for (const scope of agents) {
    await checkScope(scope, installed);
    if (!prior[scope] && !completed.has(scope)) absent.add(scope);
    preview.push([absent.has(scope) ? messages.pluginPrivateInstall : messages.pluginBackendSkipped, scope, target(scope)].join("    "));
  }
  if (state.failures.length) {
    const retry = verifiedRetryScopes(agents.map(scope => ({ scope, target: target(scope) })), {
      ok: false, results: state.successes.map(scope => ({ name, version, target: target(scope) })), failures: state.failures,
    }, absent);
    if (retry.length !== state.failures.length) review(task.file);
  }
  const batch = "all" in request && !task.source && !Object.keys(prior).length;
  preview.push(batch ? messages.pluginAllAgents : messages.pluginAgentEffects);
  const shadowedProject = installed.plugins.some(item => item.scope === "project" && item.name === name);
  if (shadowedProject) {
    preview.push(messages.pluginBackendShadow + "    " + agents.join(", "));
  }
  const interactivePreview = formatInteractiveBackendPreview({
    messages,
    project,
    archiveName: archive.name,
    inspect,
    installed,
    executable,
    agentLines: agents.map(scope => `• ${scope}：${absent.has(scope) ? `${messages.pluginPrivateInstall} → ${target(scope)}` : messages.pluginBackendSkipped}`),
    modeSummary: batch ? messages.pluginAllAgents : messages.pluginAgentEffects,
    ...(task.source !== undefined
      ? { resumeLines: [messages.pluginResume, ...state.failures.map(item => [item.scope, item.code, item.exit_code, item.message].join(" "))] }
      : {}),
    ...(shadowedProject ? { extraWarnings: [`${messages.pluginBackendShadow}：${agents.join(", ")}`] } : {}),
  });
  const verify = async () => {
    await guard.checkTarget();
    if (!isDeepStrictEqual(initial, await inventory(root, request, known)) || !isDeepStrictEqual(installed, await list())
      || !isDeepStrictEqual(backups, await backupState(root))) changed();
    for (const scope of agents) await checkScope(scope, installed);
  };
  return {
    preview, interactivePreview, plugin, agents, changes: absent.size > 0 || task.source !== undefined,
    checkPreview: () => guard.locked(verify),
    async apply(
      revalidate: () => Promise<void>,
      save: (items: PrivateReceipts) => Promise<void>,
      options?: { silent?: boolean },
    ): Promise<BackendInstallOutcome> {
      const appliedResults: PluginResponse<"installAgent">[] = [];
      const appliedTargets: string[] = [];
      await guard.locked(async () => {
        await verify();
        await revalidate();
        const persist = async () => {
          await guard.checkTarget();
          if (!isDeepStrictEqual(initial, await inventory(root, request, known))) changed();
          const additions = Object.fromEntries(state.successes.map(scope => [scope, receipt]));
          try { if (state.successes.length) await save(additions); }
          catch (cause) { throw new Error("BUSINESS_PLUGIN_BACKEND_RECORD", { cause }); }
        };
        if (task.source !== undefined) await persist();
        const write = async (scopes: string[], file: string) => {
          await revalidate();
          await guard.checkTarget();
          if (!isDeepStrictEqual(initial, await inventory(root, request, known))
            || !isDeepStrictEqual(backups, await backupState(root))) changed();
          if (!batch) {
            const current = await list();
            for (const scope of scopes) await checkScope(scope, current);
          }
          signal.throwIfAborted();
          const previous = structuredClone(state);
          const revertPending = async () => {
            if (previous.successes.length || previous.failures.length) await task.write(previous);
            else await task.clear();
          };
          state.running = scopes;
          state.pid = process.pid;
          await task.write(state);
          if (signal.aborted) {
            await revertPending();
            signal.throwIfAborted();
          }
          const args = [file, "--project", root, "--sha256", inspect.archive_sha256];
          try {
            const response = batch ? await run(root, "installAll", [...args, "--all-agents"])
              : await run(root, "installAgent", [...args, "--agent", scopes[0]!]);
            const results = reconcileReceipts({ root, scopes, name, version, file, digest: inspect.archive_sha256 }, response, state);
            await task.write(state);
            await persist();
            for (const item of results) {
              appliedResults.push(item);
              appliedTargets.push(item.target);
              if (!options?.silent) {
                process.stdout.write(item.target + "\n");
                report(item);
              }
            }
            if (state.running.length) throw new PluginProcessError(true, "receipt_mismatch", state.running.join(", "));
          } catch (error) {
            if (error instanceof PluginProcessError && !error.unknownOutcome) {
              await revertPending();
            } else if (!signal.aborted) {
              try { showList(await list()); } catch { process.stderr.write(messages.pluginBackendReceiptHint + "\n"); }
            }
            if (error instanceof PluginProcessError || (error instanceof Error &&
              ["BUSINESS_PLUGIN_BACKEND_RECORD", "BUSINESS_PLUGIN_BACKEND_CHANGED"].includes(error.message))) throw error;
            throw new Error("BUSINESS_PLUGIN_BACKEND_UNKNOWN", { cause: error });
          }
        };
        if (absent.size) await stage(async file => {
          if (batch) await write([...absent], file);
          else for (const scope of absent) await write([scope], file);
        });
        if (state.failures.length) {
          const lines = state.failures.map(item => [item.scope, item.code, item.exit_code, item.message].join(" "));
          throw new Error("BUSINESS_PLUGIN_BACKEND_PARTIAL", { cause: [state.successes.join(", "), ...lines].join("\n") });
        }
        if (task.source !== undefined || absent.size) {
          try { await guard.checkTarget(); await task.clear(); }
          catch (cause) { throw new Error("BUSINESS_PLUGIN_CLEANUP_PENDING", { cause }); }
        }
      });
      return extractBackendOutcome({
        messages,
        plugin,
        project,
        targets: appliedTargets.length ? appliedTargets : agents.map(target),
        scopes: state.successes.length ? state.successes : agents,
        ...(absent.size === 0 && task.source !== undefined ? { receiptOnly: true } : {}),
        inspect,
        results: appliedResults,
      });
    },
  };
}
