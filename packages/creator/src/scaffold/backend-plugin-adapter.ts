import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  diagnostic, executePython, parsePluginResponse, PluginProcessError, sameAbsolutePath,
  type PluginCommand, type PluginResponse,
} from "./backend-plugin-process.js";
import type { resolveBackendSource } from "./backend-plugin-source.js";
import { backendOperation } from "./plugin-installation-record.js";
import {
  backendScaffoldTool, formatBackendInstallCommand, inspectBackendEnvironment,
  type BackendEnvironmentDependencies, type BackendToolConfiguration,
} from "./backend-environment.js";
import { shellCommandLines } from "./command-hints.js";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import type { BackendArchive } from "./plugin-archive.js";

type Messages = typeof zhCN.scaffold;
export interface BackendPluginDependencies extends BackendEnvironmentDependencies {
  tool?: Readonly<BackendToolConfiguration>;
  execute?: typeof executePython;
}

export interface BackendInstallOutcome {
  readonly plugin: { readonly name: string; readonly version: string };
  readonly project: string;
  readonly targets: readonly string[];
  readonly scopes?: readonly string[];
  readonly receiptOnly?: boolean;
  readonly warnings: readonly string[];
  readonly missingDependencies: readonly string[];
  readonly undeclaredModules: readonly string[];
  readonly coreIssue?: string;
  readonly missingEnv: readonly string[];
  readonly emptyEnv: readonly string[];
  readonly writtenEnv: readonly string[];
  readonly backups: readonly string[];
}

function formatTemplate(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function extractBackendOutcome(options: {
  messages: Messages;
  plugin: { readonly name: string; readonly version: string };
  project: string;
  targets: readonly string[];
  scopes?: readonly string[];
  receiptOnly?: boolean;
  inspect: PluginResponse<"inspect">;
  results?: readonly PluginResponse<"installAgent">[];
}): BackendInstallOutcome {
  const { messages, plugin, project, targets, scopes, receiptOnly, inspect, results = [] } = options;
  const warnings: string[] = [];
  const missingDependencies: string[] = [];
  const undeclaredModules: string[] = [];
  const missingEnv: string[] = [];
  const emptyEnv: string[] = [];
  const writtenEnv: string[] = [];
  const backups: string[] = [];
  let coreIssue: string | undefined;

  const inspectCore = !inspect.core.ok
    ? `${inspect.core.ok === null ? messages.pluginBackendUnknown : messages.pluginBackendIncompatible}：${diagnostic(inspect.core.message)}`
    : undefined;

  if (!results.length) {
    warnings.push(...inspect.warnings.map(diagnostic));
    missingDependencies.push(...inspect.dependencies.filter(dep => !dep.ok).map(dep => dep.requirement.split("@", 1)[0]!.trim()));
    undeclaredModules.push(...inspect.undeclared_modules);
    coreIssue = inspectCore;
  } else {
    for (const item of results) {
      warnings.push(...item.warnings.map(diagnostic));
      const deps = item.dependencies ?? inspect.dependencies;
      missingDependencies.push(...deps.filter(dep => !dep.ok).map(dep => dep.requirement.split("@", 1)[0]!.trim()));
      undeclaredModules.push(...(item.undeclared_modules ?? inspect.undeclared_modules));
      const core = item.core ?? inspect.core;
      if (core && !core.ok && !coreIssue) {
        coreIssue = `${core.ok === null ? messages.pluginBackendUnknown : messages.pluginBackendIncompatible}：${diagnostic(core.message)}`;
      }
      if (item.env) {
        missingEnv.push(...item.env.missing.map(entry => entry.name));
        emptyEnv.push(...item.env.empty.map(entry => entry.name));
        writtenEnv.push(...item.env.written);
      }
      if (item.backup) backups.push(item.backup);
    }
  }

  return {
    plugin,
    project,
    targets: uniqueStrings(targets),
    ...(scopes?.length ? { scopes: uniqueStrings(scopes) } : {}),
    ...(receiptOnly ? { receiptOnly: true } : {}),
    warnings: uniqueStrings(warnings),
    missingDependencies: uniqueStrings(missingDependencies),
    undeclaredModules: uniqueStrings(undeclaredModules),
    ...(coreIssue ? { coreIssue } : {}),
    missingEnv: uniqueStrings(missingEnv),
    emptyEnv: uniqueStrings(emptyEnv),
    writtenEnv: uniqueStrings(writtenEnv),
    backups: uniqueStrings(backups),
  };
}

export function formatInteractiveBackendPreview(options: {
  messages: Messages;
  project: string;
  archiveName: string;
  inspect: PluginResponse<"inspect">;
  installed: PluginResponse<"list">;
  executable: string;
  installPath?: string;
  agentLines?: readonly string[];
  modeSummary: string;
  resumeLines?: readonly string[];
  extraWarnings?: readonly string[];
}): string[] {
  const { messages, project, archiveName, inspect, installed, executable, installPath, agentLines, modeSummary, resumeLines, extraWarnings } = options;
  const lines: string[] = [`${messages.pluginBackendTarget}：${project}`];
  const title = inspect.manifest.title ? diagnostic(inspect.manifest.title) : undefined;
  const titlePart = title && title !== inspect.manifest.name ? ` · ${title}` : "";
  const fromArchive = formatTemplate(messages.pluginBackendFromArchive, archiveName);
  lines.push(`${messages.pluginBackendPluginLabel}：${inspect.manifest.name} v${inspect.manifest.version}${titlePart}（${fromArchive}）`);
  if (inspect.manifest.description) {
    lines.push(`${messages.pluginBackendDescLabel}：${diagnostic(inspect.manifest.description)}`);
  }
  if (installPath) {
    lines.push(`${messages.pluginBackendInstallPathLabel}：${installPath}`);
  }
  if (inspect.manifest.assets.length) {
    lines.push(`${messages.pluginBackendAssets}：${inspect.manifest.assets.join(", ")}`);
  }
  if (inspect.manifest.env?.length) {
    const envList = inspect.manifest.env
      .map(item => `${item.name}（${item.required ? messages.pluginEnvRequired : messages.pluginEnvOptional}）`)
      .join("、");
    lines.push(`${messages.pluginBackendEnv}：${envList}`);
  }
  lines.push(`${messages.pluginBackendArchiveInfoLabel}：${formatTemplate(
    messages.pluginBackendArchiveSummary,
    String(inspect.file_count),
    formatBytes(inspect.uncompressed_size),
    inspect.archive_sha256.slice(0, 12),
  )}`);
  if (agentLines?.length) {
    lines.push(`${messages.pluginBackendAgentsLabel}：`);
    for (const line of agentLines) lines.push(`  ${line}`);
  }
  if (!installed.plugins.length) {
    lines.push(`${messages.pluginBackendInstalled}：${messages.pluginNone}`);
  } else {
    lines.push(`${messages.pluginBackendInstalled}（${installed.plugins.length}）：`);
    for (const entry of installed.plugins) {
      const version = entry.version ? ` v${entry.version}` : "";
      lines.push(`  • ${entry.name}${version}（${entry.scope}）`);
      if (!entry.valid) lines.push(`    ⚠ ${messages.pluginBackendBroken}：${diagnostic(entry.error ?? entry.dir_name)}`);
      if (entry.shadowed_by.length) lines.push(`    ⚠ ${messages.pluginBackendShadow}：${entry.shadowed_by.join(", ")}`);
      else if (entry.scope !== "project" && entry.name === inspect.manifest.name) {
        lines.push(`    ⚠ ${messages.pluginBackendShadow}：${entry.scope}`);
      }
    }
  }
  lines.push(`${messages.pluginBackendModeLabel}：${modeSummary}`);
  for (const line of resumeLines ?? []) lines.push(`${messages.pluginBackendResumeLabel}：${line}`);
  const missingDeps = inspect.dependencies.filter(dep => !dep.ok).map(dep => dep.requirement.split("@", 1)[0]!.trim());
  if (missingDeps.length) lines.push(`⚠ ${messages.pluginBackendMissing}：${missingDeps.join(", ")}`);
  if (inspect.undeclared_modules.length) lines.push(`⚠ ${messages.pluginBackendUndeclared}：${inspect.undeclared_modules.join(", ")}`);
  if (!inspect.core.ok) {
    const label = inspect.core.ok === null ? messages.pluginBackendUnknown : messages.pluginBackendIncompatible;
    lines.push(`⚠ ${label}：${diagnostic(inspect.core.message)}`);
  }
  for (const warning of inspect.warnings) lines.push(`⚠ ${messages.pluginBackendWarnings}：${diagnostic(warning)}`);
  for (const warning of extraWarnings ?? []) lines.push(`⚠ ${warning}`);
  lines.push(`${messages.pluginBackendPythonCliLabel}：${executable}`);
  lines.push(`${messages.pluginPreviewTipLabel}：${messages.pluginBackendPython}`);
  return lines;
}

async function withStaging<T>(messages: Messages, run: (directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "za38-plugin-"));
  try { return await run(await realpath(directory)); }
  finally {
    try { await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
    catch { process.stderr.write(messages.pluginBackendCleanup + " " + directory + "\n"); }
  }
}

type Context = BackendPluginDependencies & { messages: Messages };

async function prepare(dependencies: Context, signal: AbortSignal) {
  signal.throwIfAborted();
  const tool = dependencies.tool ?? backendScaffoldTool;
  const { python, packageStatus } = await inspectBackendEnvironment(tool, dependencies, "plugin");
  if (python.status !== "ready") throw new Error("BUSINESS_PLUGIN_PYTHON_REQUIRED");
  const executable = python.installation.executable;
  if (packageStatus !== "ready") {
    const instruction = packageStatus === "missing" ? tool.installCommand : packageStatus === "outdated" ? tool.upgradeCommand : null;
    const hint = formatBackendInstallCommand(executable, instruction);
    const { messages } = dependencies;
    const lines = hint ? shellCommandLines(hint, {
      single: packageStatus === "missing" ? messages.backendInstallCommand : messages.backendUpgradeCommand,
      alternatives: packageStatus === "missing" ? messages.backendInstallCommandAlternatives : messages.backendUpgradeCommandAlternatives,
      cmd: messages.shellCommandCmd,
      powerShell: messages.shellCommandPowerShell,
    }) : [executable];
    throw new Error("BUSINESS_PLUGIN_TOOL_UNAVAILABLE", { cause: lines.join("\n") });
  }
  const execute = dependencies.execute ?? executePython;
  async function run<K extends PluginCommand>(root: string, command: K, args: string[]) {
    signal.throwIfAborted();
    const argv = ["-m", "za38_02_agent_core_cli", "plugin", command.startsWith("install") ? "install" : command, ...args, "--json"];
    const result = await execute(executable, argv, root, signal);
    return parsePluginResponse(command, result);
  }
  return { executable, run };
}

export function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function details(messages: Messages, result: PluginResponse<"inspect" | "installAgent">) {
  const lines = result.warnings.map(message => messages.pluginBackendWarnings + " " + diagnostic(message));
  const append = (label: string, values?: string[]) => {
    if (values?.length) lines.push(label + "    " + values.join(", "));
  };
  append(messages.pluginBackendMissing, result.dependencies?.filter(dep => !dep.ok).map(dep => dep.requirement.split("@", 1)[0]!.trim()));
  append(messages.pluginBackendUndeclared, result.undeclared_modules);
  if (result.core && !result.core.ok) {
    const label = result.core.ok === null ? messages.pluginBackendUnknown : messages.pluginBackendIncompatible;
    lines.push(label + "    " + diagnostic(result.core.message));
  }
  if ("env" in result && result.env) {
    append(messages.pluginBackendMissingEnv, result.env.missing.map(item => item.name));
    append(messages.pluginBackendEmptyEnv, result.env.empty.map(item => item.name));
    append(messages.pluginBackendWrittenEnv, result.env.written);
  }
  if ("backup" in result && result.backup) lines.push(messages.pluginBackendBackup + "    " + result.backup);
  return lines;
}

function describeManifest(messages: Messages, manifest: PluginResponse<"pack">["manifest"]) {
  const lines = [manifest.name + " " + manifest.version, messages.pluginBackendAssets + "    " + manifest.assets.join(", ")];
  if (manifest.title) lines.push(diagnostic(manifest.title));
  if (manifest.description) lines.push(diagnostic(manifest.description));
  if (manifest.env?.length) lines.push(messages.pluginBackendEnv + "    " + manifest.env.map(item => item.name).join(", "));
  return lines;
}

/** Review the backend's actual payload. Only the requested regular file may be returned. */
export async function exportBackendPlugin(
  root: string, selected: Awaited<ReturnType<typeof resolveBackendSource>>, signal: AbortSignal, dependencies: Context,
) {
  const { run, executable } = await prepare(dependencies, signal);
  const { messages } = dependencies;
  const { name, version, dependencies: requirements } = selected.options;
  return withStaging(messages, async directory => {
    const archive = path.join(directory, "plugin.zip");
    const args = [selected.folder, "-o", archive];
    if (name) args.push("--name", name);
    if (version) args.push("--version", version);
    for (const dependency of requirements ?? []) args.push("--dependency", dependency);
    const result = await run(root, "pack", args);
    const entries = await readdir(directory, { withFileTypes: true });
    if (!sameAbsolutePath(result.archive, archive) || entries.length !== 1 || !entries[0]?.isFile()
      || entries[0].name !== "plugin.zip" || (await lstat(archive)).nlink !== 1 || !sameAbsolutePath(await realpath(archive), archive)
      || (name && result.manifest.name !== name) || (version && result.manifest.version !== version)) {
      throw new Error("BUSINESS_PLUGIN_EXPORT_INVALID");
    }
    const bytes = await readFile(archive);
    if (result.sha256 !== digest(bytes)) throw new Error("BUSINESS_PLUGIN_EXPORT_INVALID");
    process.stdout.write([
      executable, selected.folder, ...describeManifest(messages, result.manifest), "SHA-256 " + result.sha256,
      messages.pluginBackendFiles, ...result.files, ...result.warnings.map(item => messages.pluginBackendWarnings + " " + diagnostic(item)),
      messages.pluginBackendReview,
    ].join("\n") + "\n");
    return { name: "plugin.zip", bytes, manifest: result.manifest };
  });
}

function describeList(messages: Messages, list: PluginResponse<"list">, name: string) {
  const lines = [messages.pluginBackendInstalled + "    " + list.plugins.length];
  for (const entry of list.plugins) {
    lines.push([entry.scope, diagnostic(entry.title || entry.name), entry.name, diagnostic(entry.version ?? "?"), entry.dir_name, entry.path].join("    "));
    if (!entry.valid) lines.push(messages.pluginBackendBroken + "    " + diagnostic(entry.error ?? entry.dir_name));
    if (entry.shadowed_by.length) lines.push(messages.pluginBackendShadow + "    " + entry.shadowed_by.join(", "));
    if (!entry.shadowed_by.length && entry.scope !== "project" && entry.name === name) lines.push(messages.pluginBackendShadow + "    " + entry.scope);
  }
  return lines;
}

async function ensureAbsent(root: string, name: string, list: PluginResponse<"list">) {
  const folder = path.join(root, "plugin");
  const target = path.join(folder, name);
  const collision = list.plugins.some(item => item.scope === "project" &&
    (item.name === name || item.dir_name === name || sameAbsolutePath(item.path, target)));
  const exists = async (file: string) => lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  const parent = await exists(folder);
  if (collision || (parent && !parent.isDirectory()) || await exists(target)) throw new Error("BUSINESS_PLUGIN_BACKEND_CONFLICT");
  return target;
}

/** Inspect staged bytes and list the physical target before choosing a write scope. */
export async function inspectBackendInstall(archive: BackendArchive, project: string, dependencies: Context, signal: AbortSignal) {
  const { run, executable } = await prepare(dependencies, signal);
  const { messages } = dependencies;
  const root = await realpath(project);
  const stage = <T>(action: (file: string) => Promise<T>) => withStaging(messages, async directory => {
    const file = path.join(directory, "plugin.zip");
    await writeFile(file, archive.bytes, { flag: "wx" });
    return action(file);
  });
  const inspect = await stage(async file => {
    const result = await run(root, "inspect", [file]);
    if (!sameAbsolutePath(result.source, file) || result.archive_sha256 !== digest(archive.bytes)) {
      throw new Error("BUSINESS_PLUGIN_BACKEND_CHANGED");
    }
    return result;
  });
  const { name, version } = inspect.manifest;
  const plugin = { name, version, scope: "project" as const };
  const list = () => run(root, "list", ["--project", root]);
  const installed = await list();
  const preview = [
    ...describeManifest(messages, inspect.manifest), "SHA-256 " + inspect.archive_sha256,
    messages.pluginBackendFiles + " " + inspect.file_count + "    " + messages.pluginBackendSize + " " + inspect.uncompressed_size,
    ...details(messages, inspect), ...describeList(messages, installed, name), executable, messages.pluginBackendPython,
  ];
  const report = (result: PluginResponse<"installAgent">) => process.stdout.write([...details(messages, result), messages.pluginBackendLoaded].join("\n") + "\n");
  const showList = (current: PluginResponse<"list">) => process.stdout.write(describeList(messages, current, name).join("\n") + "\n");
  return { root, executable, run, inspect, plugin, stage, list, installed, preview, report, showList };
}

/** Preview outside the project. Re-stage from the original bytes only after confirmation. */
export async function planBackendPluginInstall(
  archive: BackendArchive, project: string, legacy: boolean, dependencies: Context & { root: string }, signal: AbortSignal,
  business: { id: string; version: string; key: string },
) {
  const { messages } = dependencies;
  const { root, executable, run, inspect, plugin, stage, list, installed, preview, report } = await inspectBackendInstall(archive, project, dependencies, signal);
  const { name, version } = plugin;
  const operation = await backendOperation(project, dependencies.root, business, plugin, inspect.archive_sha256);
  preview.push(messages.pluginBackendEffects, path.join(root, "plugin", name));
  const target = path.join(root, "plugin", name);
  let resume: boolean;
  try {
    resume = await operation.preview();
    if (legacy) throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW");
    if (resume) {
      await operation.checkInstalled();
      const matches = installed.plugins.filter(entry => entry.scope === "project"
        && (entry.name === name || entry.dir_name === name || sameAbsolutePath(entry.path, target)));
      const [entry] = matches;
      if (matches.length !== 1 || !entry?.valid || entry.name !== name || entry.version !== version
        || entry.dir_name !== name || !sameAbsolutePath(entry.path, target)) throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW");
      preview.push(messages.pluginReceiptOnly);
    } else await ensureAbsent(root, name, installed);
  } catch (error) {
    process.stdout.write(preview.join("\n") + "\n");
    throw error;
  }
  const interactivePreview = formatInteractiveBackendPreview({
    messages,
    project,
    archiveName: archive.name,
    inspect,
    installed,
    executable,
    installPath: target,
    modeSummary: messages.pluginBackendEffects,
    ...(resume ? { resumeLines: [messages.pluginReceiptOnly] } : {}),
  });
  return {
    preview, interactivePreview, plugin,
    async apply(revalidate: () => Promise<void>, save: () => Promise<void>, options?: { silent?: boolean }): Promise<BackendInstallOutcome> {
      let appliedResult: PluginResponse<"install"> | undefined;
      await operation.locked(async ({ start, confirm, clear, partial }) => {
        if (!isDeepStrictEqual(installed, await list())) throw new Error("BUSINESS_PLUGIN_BACKEND_CHANGED");
        const finish = async () => {
          try {
            await operation.checkTarget();
            if (!resume) await confirm();
            await operation.checkInstalled();
            await save();
          } catch (cause) { throw new Error("BUSINESS_PLUGIN_BACKEND_RECORD", { cause }); }
          try { await clear(); }
          catch (cause) { throw new Error("BUSINESS_PLUGIN_CLEANUP_PENDING", { cause }); }
        };
        if (resume) {
          await revalidate();
          return finish();
        }
        await ensureAbsent(root, name, installed);
        await stage(async file => {
          await revalidate();
          signal.throwIfAborted();
          await start();
          if (signal.aborted) {
            await clear();
            signal.throwIfAborted();
          }
          let result: PluginResponse<"install">;
          try {
            result = await run(root, "install", [file, "--project", root, "--sha256", inspect.archive_sha256]);
            if (result.name !== name || result.version !== version || result.archive_sha256 !== inspect.archive_sha256
              || !sameAbsolutePath(result.target, target) || !sameAbsolutePath(result.source, file)) {
              throw new PluginProcessError(true, "receipt_mismatch", "install");
            }
          } catch (error) {
            if (error instanceof PluginProcessError && error.batch) {
              await partial(error.batch.results.map(item => diagnostic(item.target)), error.batch.failures.map(item => diagnostic(item.scope)));
            }
            if (error instanceof PluginProcessError && !error.unknownOutcome) await clear();
            else if (!signal.aborted) {
              // Reconcile for the operator. A matching list entry alone cannot prove ownership.
              try { process.stdout.write(describeList(messages, await list(), name).join("\n") + "\n"); }
              catch { process.stderr.write(messages.pluginBackendReceiptHint + "\n"); }
            }
            if (error instanceof PluginProcessError) throw error;
            throw new Error("BUSINESS_PLUGIN_BACKEND_UNKNOWN", { cause: error });
          }
          appliedResult = result;
          if (!options?.silent) report(result);
          await finish();
        });
      });
      return extractBackendOutcome({
        messages,
        plugin,
        project,
        targets: [appliedResult?.target ?? target],
        ...(resume ? { receiptOnly: true } : {}),
        inspect,
        ...(appliedResult ? { results: [appliedResult] } : {}),
      });
    },
  };
}
