import { accountOptions, accountPreference, addYstLogin } from "./plugin-add.js";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { exportBusinessPlugins, planBusinessBundleInstall, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import { z } from "zod";
import { digest, exportBackendPlugin, planBackendPluginInstall, type BackendInstallOutcome, type BackendPluginDependencies } from "./backend-plugin-adapter.js";
import { diagnostic, PluginProcessError } from "./backend-plugin-process.js";
import { frontendTask, withInstallationLock, type InstallationCheckpoint } from "./plugin-installation-task.js";
import { publishFile } from "./plugin-publication.js";
import { releasePreview, releaseSnapshot } from "./plugin-release.js";
import { outputPathIssue, versionFilenameIssue } from "./path-input.js";
import { PluginInputError, readPluginZip } from "./plugin-input.js";
import { resolveBackendSource, validateBackendFields } from "./backend-plugin-source.js";
import { authoringPrompt, choosePlacement, createPlugin, describePlacement, resourceSummary } from "./plugin-authoring.js";
import { choosePackage } from "./plugin-definition.js";
import type { ScaffoldPrompter } from "./prompts.js";
import { planPrivateInstall } from "./backend-plugin-private.js";
import { agentScope, backendOperation, installationRecords, installationTarget, type InstallationRecord, type InstalledFrontend } from "./plugin-installation-record.js";
import { parseScaffoldArgs } from "./cli-arguments.js";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { assembleFrontend, packBusinessPlugin, readBusinessPluginArchive, validateBusinessId, type BackendArchive } from "./plugin-archive.js";

const definitionIssueCodes = new Set([
  "selected-plugin-default-export-missing",
  "selected-plugin-definition-missing",
  "selected-plugin-definition-parse",
]);

function pluginErrorCode(error: Error): string {
  const details = "details" in error ? error.details : undefined;
  if (details && typeof details === "object") {
    if ("reason" in details && typeof details.reason === "string") return details.reason;
    if ("issues" in details && Array.isArray(details.issues) && details.issues.some(
      issue => Boolean(issue && typeof issue === "object" && "code" in issue
        && typeof issue.code === "string" && definitionIssueCodes.has(issue.code)),
    )) {
      return "plugin-definition-unavailable";
    }
  }
  return "code" in error ? String(error.code) : error.message;
}

interface PluginDependencies extends BackendPluginDependencies {
  root?: string;
  checkpoint?: InstallationCheckpoint;
  runPackages?: Parameters<Awaited<ReturnType<typeof planBusinessBundleInstall>>["apply"]>[0];
  confirm?: (question: string, signal: AbortSignal) => Promise<boolean>;
  prompter?: ScaffoldPrompter;
}

function parsePluginArgs(args: string[]) {
  return parseScaffoldArgs({ args, allowPositionals: true, options: {
    ...accountOptions, project: { type: "string" }, "dry-run": { type: "boolean" }, yes: { type: "boolean", short: "y" },
    id: { type: "string" }, out: { type: "string" }, locale: { type: "string" },
    name: { type: "string" }, release: { type: "string" }, python: { type: "string" },
    "backend-archive": { type: "string" }, "backend-project": { type: "string" },
    "backend-agent": { type: "string" }, "backend-all-agents": { type: "boolean" },
    "backend-source": { type: "string" }, "backend-name": { type: "string" }, "backend-version": { type: "string" },
    "backend-dependency": { type: "string", multiple: true },
    template: { type: "string" }, npm: { type: "string" }, export: { type: "string" }, placement: { type: "string" },
    "with-locales": { type: "boolean" },
    "frontend-project": { type: "string" }, scope: { type: "string" }, restore: { type: "string" },
    optional: { type: "string" }, select: { type: "string" }, "install-only": { type: "boolean" },
    help: { type: "boolean", short: "h" },
  } });
}

type Options = ReturnType<typeof parsePluginArgs>["values"];
type Messages = typeof zhCN.scaffold;

/** Pack or install a frontend plugin, a backend project ZIP, or both. */
export async function runPluginCLI(args: string[], dependencies: PluginDependencies = {}) {
  const { values, positionals } = parsePluginArgs(args);
  const locale = values.locale === "en-US" ? enUS : zhCN;
  const messages = locale.scaffold;
  if (values.locale !== undefined && values.locale !== "en-US" && values.locale !== "zh-CN") {
    throw new Error(messages.invalidLocale);
  }
  if (values.help || !args.length) {
    process.stdout.write(messages.pluginHelp + "\n");
    return;
  }
  const [action, second, third] = positionals;
  const maxPositionals = action === "create" ? 3 : 2;
  const creatingFrontend = action === "create" && second === "frontend";
  if (positionals.length > maxPositionals || (!creatingFrontend && positionals.some(arg => arg === ""))) {
    throw new Error(messages.pluginHelp);
  }
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string" || value.trim()) continue;
    if (creatingFrontend && ["template", "npm", "export"].includes(key)) continue;
    if (action === "pack" && values["backend-project"] && ["backend-name", "backend-version", "backend-source"].includes(key)) continue;
    throw new Error(format(messages.optionValueRequired, "--" + key));
  }
  const context = {
    ...dependencies, root: dependencies.root ?? process.cwd(), messages, errors: locale.pluginErrors as Record<string, string>,
    ...(values.python && { explicitPython: values.python.trim() }),
  };
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  const ownPrompt = dependencies.prompter ? undefined : authoringPrompt(abort.signal, messages);
  const prompt = dependencies.prompter ?? ownPrompt!;
  try {
    const addOptions = ["project", "dry-run", "yes", ...Object.keys(accountOptions)];
    if (action === "add") {
      if (second !== "yst-login" || Object.keys(values).some(key => ![...addOptions, "locale"].includes(key))) throw new Error(messages.pluginHelp);
      const account = accountPreference(values, messages);
      const target = await frontendRoot(path.resolve(context.root, values.project ?? ".")).catch((error: unknown) => {
        if (error instanceof Error && error.message === "BUSINESS_PLUGIN_TARGET_REQUIRED") {
          throw new Error(messages.ystFrontendRequired, { cause: error });
        }
        throw error;
      });
      return await addYstLogin(target, prompt, messages, {
        account, preview: Boolean(values["dry-run"]), yes: Boolean(values.yes),
      }, abort.signal);
    }
    if (addOptions.some(key => Object.hasOwn(values, key))) throw new Error(messages.pluginHelp);
    const privateAgent = values["backend-agent"];
    if ((privateAgent || values["backend-all-agents"]) && (action !== "install" || values.scope === "frontend"
      || (privateAgent && (values["backend-all-agents"] || !agentScope.safeParse(privateAgent).success)))) {
      throw new Error(messages.pluginHelp);
    }
    const sourceOptions = values["backend-source"] !== undefined || values["backend-name"] !== undefined
      || values["backend-version"] !== undefined || values["backend-dependency"] !== undefined;
    if (sourceOptions && (action !== "pack" || !values["backend-project"] || values["backend-archive"])) throw new Error(messages.pluginHelp);
    if (action !== "create" && (values.template || values.npm || values.export || values["with-locales"])) throw new Error(messages.pluginHelp);
    if ((action !== "pack" && values.optional) || (action !== "install" && (values.select || values["install-only"] || values.scope || values["frontend-project"] || values.restore))
      || (action === "create" && values.placement) || ((values.placement || values.restore) && values["install-only"])) throw new Error(messages.pluginHelp);
    if (action === "create") {
      if (second !== "frontend" || values.id || values.name || values.release || values.out || values.python || values["backend-archive"] || values["backend-project"]) {
        throw new Error(messages.pluginHelp);
      }
      await createPlugin(await frontendRoot(context.root), third, values, prompt, messages, abort.signal);
    } else if (action === "pack") await pack(second, values, context, abort.signal, prompt);
    else if (action === "install" && second) await install(second, values, context, abort.signal, prompt);
    else throw new Error(messages.pluginHelp);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (error instanceof PluginInputError) throw new Error(`${error.hint} [${error.message}]`, { cause: error });
    const code = pluginErrorCode(error);
    const errors: Record<string, string> = locale.pluginErrors;
    if (!Object.hasOwn(errors, code)) throw error;
    const detail = error instanceof PluginProcessError ? backendDiagnostic(error, messages)
      : error.cause instanceof AggregateError ? error.cause.message
      : [
        "BUSINESS_PLUGIN_BACKEND_PARTIAL", "BUSINESS_PLUGIN_AGENT_REQUIRED", "BUSINESS_PLUGIN_BACKEND_CONFLICT",
        "BUSINESS_PLUGIN_WRITE_FAILED", "BUSINESS_PLUGIN_TEMPLATE_INVALID",
        "BUSINESS_PLUGIN_RECOVERY_REQUIRED", "BUSINESS_PLUGIN_CLEANUP_PENDING", "BUSINESS_PLUGIN_DEFINITION_NOT_SAVED", "BUSINESS_PLUGIN_RELEASE_CHANGED", "BUSINESS_PLUGIN_CONFLICT", "BUSINESS_PLUGIN_PRIVATE_RESOURCE", "BUSINESS_PLUGIN_VERSION_CONFLICT",
        "BUSINESS_PLUGIN_BACKEND_BUSY", "BUSINESS_PLUGIN_BACKEND_REVIEW", "BUSINESS_PLUGIN_BACKEND_SOURCE", "BUSINESS_PLUGIN_TOOL_UNAVAILABLE", "BUSINESS_PLUGIN_LOCALE_INVALID", "BUSINESS_PLUGIN_RESOURCE_INVALID",
        "BUSINESS_PLUGIN_DEPENDENCY_CONFLICT", "BUSINESS_PLUGIN_OPTIONAL_DEPENDENCY",
      ].includes(code) ? error.cause : undefined;
    throw new Error(`${errors[code]}${detail ? ` (${detail})` : ""} [${code}]`, { cause: error });
  } finally {
    ownPrompt?.close();
    process.off("SIGINT", stop);
  }
}

function backendDiagnostic(error: PluginProcessError, messages: Messages) {
  const { reason, batch } = error;
  let hint = messages.pluginBackendReceiptHint;
  if (reason === "start_failed") hint = messages.pluginBackendStartHint;
  else if (reason === "missing_name") hint = messages.pluginBackendNameRequired;
  else if (reason === "invalid_name") hint = messages.pluginBackendNameInvalid;
  else if (reason === "invalid_version") hint = messages.pluginBackendVersionInvalid;
  else if (reason === "invalid_dependency") hint = messages.pluginBackendDependencyInvalid;
  else if (["unknown_source", "empty_source",
    "source_not_found", "output_exists", "invalid_output"].includes(reason)) hint = messages.pluginBackendSourceHint;
  else if (["plugin_exists", "not_a_project", "agent_not_found", "no_agents", "unsafe_target", "not_installed",
    "downgrade_not_allowed", "invalid_options"].includes(reason)) hint = messages.pluginBackendTargetHint;
  else if (["dependency_install_failed", "env_write_failed", "backup_failed", "remove_failed"].includes(reason)) hint = messages.pluginBackendWriteHint;
  else if (["missing_manifest", "name_mismatch", "invalid_manifest", "unsupported_schema", "invalid_env", "invalid_assets",
    "invalid_archive", "empty_archive", "unsafe_path", "symlink_entry", "encrypted_entry", "duplicate_entry", "path_conflict",
    "case_conflict", "invalid_sha256", "archive_too_large", "uncompressed_too_large", "file_too_large", "too_many_files", "hash_mismatch",
    "missing_file", "unexpected_file"].includes(reason)) hint = messages.pluginBackendArchiveHint;
  return [hint, reason, error.detail,
    ...(batch?.results.map(item => messages.pluginBackendInstalled + " " + diagnostic(item.target)) ?? []),
    ...(batch?.failures.map(item => [diagnostic(item.scope), diagnostic(item.code), item.exit_code, diagnostic(item.message)].join(" ")) ?? []),
  ].join(" ");
}

type Context = PluginDependencies & { root: string; messages: Messages; errors: Record<string, string> };

// Only the layouts written by createWorkspace are eligible for implicit selection.
const workspace = z.object({
  schemaVersion: z.literal(1),
  frontend: z.object({ directory: z.enum([".", "frontend"]) }).nullable(),
  backend: z.object({ directory: z.enum([".", "backend"]) }).nullable(),
});

async function readWorkspace(root: string) {
  try {
    return workspace.parse(JSON.parse(await readFile(path.join(root, ".agent-ui", "workspace.json"), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("BUSINESS_PLUGIN_INVALID_WORKSPACE", { cause: error });
  }
}

async function projectDirectory(root: string, directory: string | undefined, messages?: Messages) {
  if (directory === undefined) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  const target = path.resolve(root, directory);
  const stat = await lstat(target).catch(() => undefined);
  if (!stat?.isDirectory()) {
    if (!messages) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
    const hint = !stat ? messages.pluginBackendPathMissing : stat.isSymbolicLink() ? messages.pluginSourceLink : messages.pluginBackendPathNotDir;
    throw new PluginInputError("BUSINESS_PLUGIN_TARGET_REQUIRED", `--backend-project ${directory} ${hint}`);
  }
  return target;
}

async function frontendRoot(root: string) {
  const layout = await readWorkspace(root);
  return layout ? projectDirectory(root, layout.frontend?.directory) : root;
}

function splitList(input: string | undefined) {
  return input ? input.split(",").map(token => token.trim()) : undefined;
}

function placementOptions(input: string | undefined, ids: string[], messages: Messages) {
  const choices = new Map<string, string>();
  if (input) for (const raw of input.split(",")) {
    const token = raw.trim();
    const eq = token.indexOf("=");
    const [id, value, extra] = eq >= 0
      ? [token.slice(0, eq).trim(), token.slice(eq + 1).trim(), token.indexOf("=", eq + 1) >= 0 ? "" : undefined]
      : [ids.length === 1 ? ids[0] : undefined, token, undefined];
    if (!id || !ids.includes(id) || !value || extra !== undefined || choices.has(id)) {
      throw new PluginInputError("BUSINESS_PLUGIN_DEFINITION_INVALID", messages.pluginInvalidPlacement);
    }
    choices.set(id, value);
  }
  return choices;
}

const slotOverridePattern = /^([a-z0-9-]+)\.([\w-]+)$/u;

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

function formatCdLine(baseDir: string, targetPath: string): string | undefined {
  const relative = path.relative(baseDir, targetPath);
  if (relative === "") return undefined;
  const display = !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : targetPath;
  return `  cd ${/\s/u.test(display) ? `"${display}"` : display}`;
}

function formatRelativeTarget(baseDir: string, targetPath: string): string {
  const relative = path.relative(baseDir, targetPath);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : targetPath;
}

function frontendDevCommand(manager: string | undefined): string {
  if (manager === "npm") return "npm run dev";
  return `${manager || "pnpm"} dev`;
}

function buildInstallSummary(options: {
  root: string;
  messages: Messages;
  metadata: { readonly id: string; readonly name: string; readonly version: string };
  frontend?: {
    readonly project: string;
    readonly changed: boolean;
    readonly pluginIds: readonly string[];
    readonly manualPluginIds: readonly string[];
    readonly installOnly: boolean;
    readonly resolvedDependencies: readonly string[];
    readonly packageManager?: string;
  };
  backend?: {
    readonly project: string;
    readonly outcome?: BackendInstallOutcome;
    readonly skippedPlugin?: { readonly name: string; readonly version: string };
  };
}): string {
  const { root, messages, metadata, frontend, backend } = options;
  const sections: string[] = [
    format(messages.pluginInstallSummaryPackage, metadata.name, metadata.version, metadata.id),
  ];

  if (frontend) {
    const lines: string[] = [
      messages.pluginSectionFrontend,
      format(messages.pluginInstallSummaryDir, frontend.project),
    ];
    if (frontend.changed) {
      if (frontend.pluginIds.length) {
        lines.push(format(messages.pluginInstallSummaryFrontendPlugins, frontend.pluginIds.join("、")));
      }
      if (frontend.installOnly) {
        lines.push(messages.pluginInstallSummaryFrontendInactive);
      } else if (frontend.manualPluginIds.length) {
        lines.push(`⚠ ${format(messages.pluginInstallSummaryFrontendManual, frontend.manualPluginIds.join("、"))}`);
      } else {
        lines.push(messages.pluginInstallSummaryFrontendActive);
      }
      if (frontend.resolvedDependencies.length) {
        lines.push(format(messages.pluginInstallSummaryFrontendDeps, frontend.resolvedDependencies.join(", ")));
      }
    } else {
      lines.push(messages.pluginInstallSummaryFrontendNoChange);
    }
    const cdLine = formatCdLine(root, frontend.project);
    const devCmd = frontendDevCommand(frontend.packageManager);
    lines.push(messages.pluginInstallSummaryFrontendStartTitle);
    if (cdLine) lines.push(cdLine);
    lines.push(`  ${devCmd.padEnd(21)} # ${messages.pluginInstallSummaryFrontendRun}`);
    sections.push(lines.join("\n"));
  }

  if (backend) {
    const lines: string[] = [
      messages.pluginSectionBackend,
      format(messages.pluginInstallSummaryDir, backend.project),
    ];
    const outcome = backend.outcome;
    if (outcome) {
      if (outcome.receiptOnly) {
        lines.push(format(messages.pluginInstallSummaryBackendReceiptOnly, outcome.plugin.name, outcome.plugin.version));
      } else if (outcome.scopes?.length) {
        lines.push(format(messages.pluginInstallSummaryBackendAgents, outcome.plugin.name, outcome.plugin.version, outcome.scopes.join("、")));
      } else {
        const displayTarget = outcome.targets[0] ? formatRelativeTarget(backend.project, outcome.targets[0]) : `plugin/${outcome.plugin.name}`;
        lines.push(format(messages.pluginInstallSummaryBackendWritten, outcome.plugin.name, outcome.plugin.version, displayTarget));
      }
      if (outcome.missingDependencies.length) {
        lines.push(`⚠ ${messages.pluginBackendMissing}：${outcome.missingDependencies.join(", ")}`);
      }
      if (outcome.undeclaredModules.length) {
        lines.push(`⚠ ${messages.pluginBackendUndeclared}：${outcome.undeclaredModules.join(", ")}`);
      }
      if (outcome.coreIssue) lines.push(`⚠ ${outcome.coreIssue}`);
      if (outcome.missingEnv.length) {
        lines.push(`⚠ ${messages.pluginBackendMissingEnv}：${outcome.missingEnv.join(", ")}`);
      }
      if (outcome.emptyEnv.length) {
        lines.push(`⚠ ${messages.pluginBackendEmptyEnv}：${outcome.emptyEnv.join(", ")}`);
      }
      if (outcome.writtenEnv.length) {
        lines.push(`${messages.pluginBackendWrittenEnv}：${outcome.writtenEnv.join(", ")}`);
      }
      if (outcome.backups.length) {
        lines.push(`${messages.pluginBackendBackup}：${outcome.backups.join(", ")}`);
      }
      for (const warning of outcome.warnings) {
        lines.push(`⚠ ${messages.pluginBackendWarnings}：${warning}`);
      }
      lines.push(`${messages.pluginPreviewTipLabel}：${messages.pluginInstallSummaryBackendHint}`);
    } else if (backend.skippedPlugin) {
      lines.push(format(messages.pluginInstallSummaryBackendSkipped, backend.skippedPlugin.name, backend.skippedPlugin.version));
    }
    const cdLine = formatCdLine(root, backend.project);
    lines.push(messages.pluginInstallSummaryBackendStartTitle);
    if (cdLine) lines.push(cdLine);
    if (outcome?.missingDependencies.length) {
      lines.push(`  ${"uv sync".padEnd(21)} # ${messages.pluginInstallSummaryBackendSync}`);
    }
    lines.push(`  ${"uv run python main.py".padEnd(21)} # ${messages.pluginInstallSummaryBackendRun}`);
    sections.push(lines.join("\n"));
  }

  return sections.join("\n\n");
}

function bumpPatchVersion(version: string): string {
  const match = /^(\d+\.\d+\.)(\d+)$/u.exec(version);
  return match ? `${match[1]}${Number(match[2]) + 1}` : `${version}-1`;
}

function suggestAlternativeOutput(root: string, output: string): string {
  const rel = path.relative(root, output) || path.basename(output);
  return /\.zip$/iu.test(rel) ? rel.replace(/\.zip$/iu, "-1.zip") : `${rel}-1.zip`;
}

async function withSpinner<T>(prompter: ScaffoldPrompter, start: string, done: string, task: () => Promise<T>): Promise<T> {
  const spin = prompter.spinner(start);
  try {
    const result = await task();
    spin.stop(done);
    return result;
  } catch (error) {
    spin.error();
    throw error;
  }
}

async function pack(input: string | undefined, options: Options, ctx: Context, signal: AbortSignal, prompter: ScaffoldPrompter) {
  const { root, messages } = ctx;
  if (prompter.isInteractive) prompter.intro(messages.pluginPackIntro);
  const interactive = !input && !options.id && !options.name && !options.release && !options["backend-archive"] && !options["backend-project"];
  if (options["backend-project"]) {
    if (options["backend-source"] !== undefined && !options["backend-source"].trim()) {
      throw new PluginInputError("BUSINESS_PLUGIN_BACKEND_SOURCE", "--backend-source " + messages.pluginBackendSourceRequired);
    }
    validateBackendFields({
      name: options["backend-name"], version: options["backend-version"], dependencies: options["backend-dependency"],
    }, messages);
  }
  const { out } = options;
  if (out !== undefined) {
    const issue = outputPathIssue(root, out, messages);
    if (issue) throw new PluginInputError("BUSINESS_PLUGIN_WRITE_FAILED", "--out " + issue);
  }
  const layout = interactive ? await readWorkspace(root) : undefined;
  const selection = interactive ? await choosePackage(root, () => frontendRoot(root), prompter, messages, layout?.backend?.directory, out) : undefined;
  const definition = selection?.value;
  const ids = definition?.frontend?.plugins.map(item => item.id) ?? splitList(input) ?? [];
  const optional = new Set(definition?.frontend?.plugins.filter(item => !item.required).map(item => item.id) ?? splitList(options.optional) ?? []);
  if (ids.some(item => !item) || (interactive && options.optional)) throw new Error(messages.pluginHelp);
  if ([...optional].some(id => !ids.includes(id))) throw new Error(format(messages.pluginInvalidOptional, ids.join(", ") || messages.pluginNone));
  const id = definition?.id ?? options.id;
  const name = definition?.name ?? options.name;
  const release = definition?.version ?? options.release;
  const archive = definition?.backend && "archive" in definition.backend ? definition.backend.archive : options["backend-archive"];
  const project = definition?.backend && "project" in definition.backend ? definition.backend.project : options["backend-project"];
  if (!id || (archive && project) || (options.python && !project) || (ids.length === 1 && input && (options.name || options.release))
    || (!ids.length && (!name || !release || !(archive || project) || options.placement))) {
    throw new Error(messages.pluginHelp);
  }
  validateBusinessId(id);
  let backend: BackendArchive | undefined;
  if (archive) {
    const file = path.resolve(root, archive);
    backend = { name: path.basename(file), bytes: selection?.archiveBytes ?? await readPluginZip(file, "backend", messages) };
  }
  let backendSource: { directory: string; selected: Awaited<ReturnType<typeof resolveBackendSource>> } | undefined;
  if (project) {
    const directory = await projectDirectory(root, project, messages);
    const prior = definition?.backend && "project" in definition.backend ? definition.backend : {
      project, source: options["backend-source"], name: options["backend-name"],
      version: options["backend-version"], dependencies: options["backend-dependency"],
    };
    backendSource = { directory, selected: await resolveBackendSource(directory, prior, { messages }) };
  }
  let plugin: Parameters<typeof packBusinessPlugin>[1];
  const overrides = new Map<string, BusinessPlacement>();
  if (ids.length) {
    const choices = placementOptions(options.placement, ids, messages);
    const targetFrontend = await frontendRoot(root);
    const exported = await withSpinner(
      prompter,
      messages.pluginSpinExportFrontend,
      messages.pluginSpinExportFrontendDone,
      () => exportBusinessPlugins(targetFrontend, ids, id),
    );
    for (const [index, item] of exported.entries()) {
      const instance = item.composition.instances[0]!;
      const key = instance.pluginId;
      const role = optional.has(key) ? messages.pluginOptionalItem : messages.pluginRequiredItem;
      if (!prompter.isInteractive) {
        process.stdout.write(key + "    " + role + "\n");
      }
      const override = await choosePlacement(item, messages, prompter, choices.get(key), interactive, selection?.priorPlacement(key));
      if (override) {
        overrides.set(key, override);
        instance.placement = override;
        if (!prompter.isInteractive) process.stdout.write(describePlacement(override, messages) + "\n");
      }
      const lines = resourceSummary(messages, item.manifest.plugins[0].localization, item.dependencies.dependencies, item.missing);
      if (item.noCommonLocale) lines.push(messages.pluginNoCommonLocale);
      if (prompter.isInteractive) {
        const details: string[] = [
          `${messages.pluginPlacementLabel}：${describePlacement(instance.placement, messages)}`,
          ...lines,
        ];
        if (item.resources.size) {
          details.push(`${messages.pluginSharedResources}：${[...item.resources.keys()].join(", ")}`);
          details.push(messages.pluginCrossBundleLimit);
        }
        const heading = exported.length > 1 ? `[${index + 1}/${exported.length}] ${key}（${role}）` : `${key}（${role}）`;
        prompter.info([heading, ...details.map(line => `  ${line}`)].join("\n"));
      } else {
        for (const line of lines) process.stdout.write(line + "\n");
        if (item.resources.size) {
          process.stdout.write(`${messages.pluginSharedResources}    ${[...item.resources.keys()].join(", ")}\n${messages.pluginCrossBundleLimit}\n`);
        }
      }
    }
    const bundle = assembleFrontend(exported, optional);
    plugin = { ...bundle, name: name ?? bundle.name, version: release ?? bundle.version };
  } else {
    plugin = { name: name!, version: release! };
  }
  if (out === undefined && versionFilenameIssue(plugin.version, messages)) throw new Error(messages.pluginInvalidFilenameVersion);
  let output = path.resolve(root, out ?? `${id}-${plugin.version}.zip`);
  let explicitOut = out !== undefined;
  for (;;) {
    const issue = outputPathIssue(root, output, messages);
    if (issue) throw new PluginInputError("BUSINESS_PLUGIN_WRITE_FAILED", (explicitOut ? "--out " : "") + issue);
    const existing = await lstat(output).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new PluginInputError("BUSINESS_PLUGIN_WRITE_FAILED", messages.pluginOutputPathInvalid + " " + output);
    });
    if (!existing) break;
    if (!selection || !prompter.isInteractive) {
      throw new PluginInputError("BUSINESS_PLUGIN_OUTPUT_EXISTS", ctx.errors.BUSINESS_PLUGIN_OUTPUT_EXISTS + " " + output);
    }
    prompter.warn(format(messages.pluginOutputExistsWarn, path.relative(root, output) || output));
    const resolution = await prompter.select<"version" | "out" | "cancel">({
      message: messages.pluginOutputExistsSelect,
      options: [
        { value: "version", label: messages.pluginOutputExistsBumpVersion, hint: messages.pluginOutputExistsBumpHint },
        { value: "out", label: messages.pluginOutputExistsRename, hint: messages.pluginOutputExistsRenameHint },
        { value: "cancel", label: messages.pluginOutputExistsCancel },
      ],
      initialValue: "version",
      fallbackPrompt: messages.pluginOutputExistsSelect,
      fallbackDefault: "cancel",
      parseFallback: answer => (answer === "version" || answer === "out" ? answer : "cancel"),
    });
    if (resolution === "cancel") {
      prompter.info(messages.pluginOperationCancelled);
      return;
    }
    if (resolution === "version") {
      const nextVersion = await prompter.text({
        message: messages.pluginVersion,
        defaultValue: versionFilenameIssue(plugin.version, messages) ? undefined : bumpPatchVersion(plugin.version),
        validate: value => versionFilenameIssue(value, messages),
      });
      const versionIssue = versionFilenameIssue(nextVersion, messages);
      if (versionIssue) throw new PluginInputError("BUSINESS_PLUGIN_DEFINITION_INVALID", versionIssue);
      plugin = { ...plugin, version: nextVersion };
      selection.value.version = nextVersion;
      output = path.join(path.dirname(output), `${id}-${plugin.version}.zip`);
      explicitOut = false;
    } else {
      const nextOut = await prompter.text({
        message: messages.pluginOutputPathPrompt,
        defaultValue: suggestAlternativeOutput(root, output),
        validate: value => outputPathIssue(root, value, messages),
      });
      output = path.resolve(root, nextOut);
      explicitOut = false;
    }
  }
  let backendManifest: Awaited<ReturnType<typeof exportBackendPlugin>>["manifest"] | undefined;
  if (backendSource) {
    if (prompter.isInteractive) prompter.info(messages.pluginSpinExportBackend);
    const exported = await exportBackendPlugin(backendSource.directory, backendSource.selected, signal, ctx);
    backend = exported;
    backendManifest = exported.manifest;
  }
  let save = false;
  if (selection) {
    selection.value.lastExport = releaseSnapshot("dependencies" in plugin ? plugin.dependencies.dependencies : [], backendManifest);
    const preview = releasePreview(selection.previous, selection.value, messages);
    if (prompter.isInteractive) {
      const summaryLines = [
        `${messages.pluginBusinessIdLabel}：${id}`,
        `${plugin.name} v${plugin.version}（${selection.value.publisher.name}）`,
        "",
        ...(ids.length
          ? [`${messages.pluginPackFrontendLabel}：${ids.map(itemId => `${itemId}（${optional.has(itemId) ? messages.pluginOptionalItem : messages.pluginRequiredItem}）`).join("、")}`]
          : []),
        ...((archive ?? project) ? [`${messages.pluginPackBackendLabel}：${archive ?? project}`] : []),
        `${messages.pluginPackOutputLabel}：${output}`,
        ...(preview.length ? ["", ...preview.map(line => line.replace(/ {4}/gu, " · ").replace(/∅/gu, messages.pluginNone))] : []),
      ];
      prompter.note(summaryLines.join("\n"), messages.pluginPackPreviewTitle);
    } else {
      process.stdout.write(preview.join("\n") + "\n");
      process.stdout.write([id, plugin.name, plugin.version, ids.join(","), archive ?? project, output].filter(Boolean).join("    ") + "\n");
    }
    if (!await prompter.confirm({ message: messages.pluginPackConfirm, initialValue: true })) {
      if (prompter.isInteractive) prompter.info(messages.pluginOperationCancelled);
      else process.stdout.write(messages.pluginOperationCancelled + "\n");
      return;
    }
    save = await prompter.confirm({ message: messages.pluginSave, initialValue: true });
  }
  signal.throwIfAborted();
  const cleanup = await withSpinner(
    prompter,
    messages.pluginSpinPacking,
    messages.pluginSpinPackingDone,
    () => publishFile(output, packBusinessPlugin(id, plugin, backend, definition?.publisher.name), readBusinessPluginArchive, signal),
  );
  if (cleanup) process.stderr.write(messages.pluginTempCleanup + " " + cleanup + "\n");
  if (prompter.isInteractive) {
    prompter.success(`${messages.pluginPacked}：${plugin.name} v${plugin.version}\n${output}`);
  } else {
    process.stdout.write(`${messages.pluginPacked} ${plugin.name} ${plugin.version}\n${output}\n`);
  }
  if (save && selection) {
    try { await selection.save(overrides, signal); }
    catch (cause) {
      throw new Error("BUSINESS_PLUGIN_DEFINITION_NOT_SAVED", { cause: output + " " + (cause instanceof Error ? pluginErrorCode(cause) : "") });
    }
  }
  if (prompter.isInteractive) prompter.outro(messages.pluginPackOutro);
}

async function install(input: string, options: Options, ctx: Context, signal: AbortSignal, prompter: ScaffoldPrompter): Promise<void> {
  const { root, messages } = ctx;
  if (prompter.isInteractive) prompter.intro(messages.pluginInstallIntro);
  if (options.id || options.out || options.name || options.release || options["backend-archive"]
    || (options.scope && !["frontend", "backend", "both"].includes(options.scope))) throw new Error(messages.pluginHelp);
  const inputFile = path.resolve(root, input);
  const original = await readPluginZip(inputFile, "business", messages);
  const archive = readBusinessPluginArchive(original);
  const { metadata, source, backend } = archive;
  const withFrontend = !!source && options.scope !== "backend";
  const withBackend = !!backend && options.scope !== "frontend";
  const privateRequest = options["backend-agent"] ? { agent: options["backend-agent"] }
    : options["backend-all-agents"] ? { all: true as const } : undefined;
  if ((!withBackend && !withFrontend) || (options.scope === "both" && !(source && backend))
    || (!withBackend && (privateRequest || options.python || options["backend-project"]))
    || (!withFrontend && (options.select || options["install-only"] || options.placement || options.restore || options["frontend-project"]))) {
    throw new Error(messages.pluginHelp);
  }
  const layout = await readWorkspace(root);
  const store = await installationRecords(root, metadata.id, true);
  const { current, peers } = store;
  const interactiveHeader = [
    `${messages.pluginBusinessIdLabel}：${metadata.id}`,
    `${metadata.name} v${metadata.version}（${metadata.publisher.name}）`,
  ];
  const preview = [metadata.name + " " + metadata.version + "    " + metadata.id + "    " + metadata.publisher.name];
  const receipt = { status: "installed" as const, version: metadata.version };
  // Resolve all selected targets before probing Python or planning any new writes.
  const conflicts: string[] = [];
  function checkVersion(label: string, project: string, previous: typeof receipt | undefined, identity?: string) {
    if (!previous || previous.version === metadata.version) return;
    conflicts.push([label, project, previous.version + " → " + metadata.version, identity].filter(Boolean).join("    "));
  }
  const backendDirectory = options["backend-project"] ?? layout?.backend?.directory ?? (!layout && !source ? "." : undefined);
  const frontendDirectory = options["frontend-project"] ?? (layout ? layout.frontend?.directory : ".");
  let backendTarget: { key: string; project: string } | undefined;
  let backendKey: string | undefined;
  let priorBackend: InstallationRecord["backend"][string] | undefined;
  if (backend && withBackend) {
    backendTarget = await installationTarget(root, backendDirectory);
    backendKey = backendTarget.key;
    priorBackend = current.backend[backendTarget.key];
    const installed = priorBackend?.plugin;
    if (privateRequest) {
      for (const [scope, previous] of Object.entries(current.privateBackend?.[backendKey] ?? {})) {
        if ("agent" in privateRequest && privateRequest.agent !== scope) continue;
        checkVersion(messages.pluginBackendTarget, path.join(backendTarget.project, scope), previous,
          [messages.pluginReleaseBackend, previous.plugin.name, previous.plugin.version].join(" "));
      }
    } else checkVersion(messages.pluginBackendTarget, backendTarget.project, priorBackend,
      installed && [messages.pluginReleaseBackend, installed.name, installed.version].join(" "));
  }
  let frontendTarget: { key: string; project: string } | undefined;
  let frontendKey: string | undefined;
  if (withFrontend) {
    frontendTarget = await installationTarget(root, frontendDirectory);
    frontendKey = frontendTarget.key;
    checkVersion(messages.pluginFrontendTarget, frontendTarget.project, current.frontend[frontendTarget.key]);
  }
  if (conflicts.length) {
    throw new Error("BUSINESS_PLUGIN_VERSION_CONFLICT", { cause: [metadata.id, ...conflicts].join("\n") });
  }
  if (frontendTarget) {
    const previous = current.frontend[frontendTarget.key];
    if (previous) {
      const roles = new Map(archive.plugins.map(item => [item.id, item.required]));
      const changed = previous.plugins.filter(item => roles.get(item.pluginId) !== item.required);
      if (changed.length) {
        throw new Error("BUSINESS_PLUGIN_RELEASE_CHANGED", {
          cause: [metadata.id, metadata.version, frontendTarget.project, ...changed.map(item => item.pluginId)].join("    "),
        });
      }
      preview.push([messages.pluginInstalledScope, ...previous.plugins.map(item => item.pluginId)].join("    "));
    }
  }
  const confirm = async () => {
    signal.throwIfAborted();
    const confirmed = ctx.confirm
      ? await ctx.confirm(messages.pluginConfirm, signal)
      : await prompter.confirm({ message: messages.pluginConfirm, initialValue: true });
    if (!confirmed) {
      if (prompter.isInteractive) prompter.info(messages.pluginCancelled);
      else process.stdout.write(messages.pluginCancelled + "\n");
    }
    return confirmed;
  };
  const revalidate = async () => {
    signal.throwIfAborted();
    await store.unchanged();
    if (!original.equals(await readPluginZip(inputFile, "business", messages)) || !isDeepStrictEqual(layout, await readWorkspace(root))
      || (withBackend && (await installationTarget(root, backendDirectory)).key !== backendKey)
      || (withFrontend && (await installationTarget(root, frontendDirectory)).key !== frontendKey)) {
      throw new Error(withBackend ? "BUSINESS_PLUGIN_BACKEND_CHANGED" : "BUSINESS_PLUGIN_LAYOUT_CHANGED");
    }
  };
  let privateInstall: Awaited<ReturnType<typeof planPrivateInstall>> | undefined;
  let installBackend: Awaited<ReturnType<typeof planBackendPluginInstall>> | undefined;
  let skipBackend: Awaited<ReturnType<typeof backendOperation>> | undefined;
  let cleanBackend = false;
  let interactiveBackendPreview: string[] | undefined;
  if (backend && withBackend && backendTarget) {
    const business = { id: metadata.id, version: metadata.version, key: backendTarget.key };
    preview.push(messages.pluginBackendTarget + "    " + backendTarget.project + "    (" + backend.name + ")");
    if (privateRequest) {
      if (priorBackend && !priorBackend.plugin) throw new Error("BUSINESS_PLUGIN_BACKEND_REVIEW");
      privateInstall = await withSpinner(
        prompter,
        messages.pluginSpinPlanBackend,
        messages.pluginSpinPlanBackendDone,
        () => planPrivateInstall(backend, backendTarget.project, privateRequest, business,
          current.privateBackend?.[backendTarget.key] ?? {}, ctx, signal),
      );
      preview.push(...privateInstall.preview);
      interactiveBackendPreview = [messages.pluginSectionBackend, ...privateInstall.interactivePreview];
    } else if (priorBackend?.plugin) {
      skipBackend = await backendOperation(backendTarget.project, root, business, priorBackend.plugin, digest(backend.bytes));
      cleanBackend = await skipBackend.preview();
      await skipBackend.checkInstalled();
      if (cleanBackend) preview.push(messages.pluginResume);
      preview.push([messages.pluginBackendSkipped, priorBackend.plugin.name, priorBackend.plugin.version].join("    "));
      interactiveBackendPreview = [
        messages.pluginSectionBackend,
        `${messages.pluginBackendTarget}：${backendTarget.project}`,
        `${messages.pluginBackendPluginLabel}：${priorBackend.plugin.name} v${priorBackend.plugin.version}（${format(messages.pluginBackendFromArchive, backend.name)}）`,
        `${messages.pluginBackendStatusLabel}：${messages.pluginBackendSkipped}`,
        ...(cleanBackend ? [`${messages.pluginBackendResumeLabel}：${messages.pluginResume}`] : []),
      ];
    } else {
      installBackend = await withSpinner(
        prompter,
        messages.pluginSpinPlanBackend,
        messages.pluginSpinPlanBackendDone,
        () => planBackendPluginInstall(backend, backendTarget.project, !!priorBackend, ctx, signal, business),
      );
      preview.push(...installBackend.preview);
      interactiveBackendPreview = [messages.pluginSectionBackend, ...installBackend.interactivePreview];
    }
  }
  async function reuseBackend() {
    const operation = skipBackend;
    if (operation) await operation.locked(async ({ clear }) => {
      await operation.checkInstalled();
      if (cleanBackend) await clear();
    });
  }
  const task = frontendTarget && await frontendTask(root, frontendTarget, archive, [current, ...peers]);
  if (task?.pending && frontendTarget) {
    const target = frontendTarget;
    const pending = task.pending;
    const choices = pending.selection;
    const expectedAgents = mergeBackendAgents(pending.previous ?? undefined, backendKey, privateInstall?.agents);
    if (installBackend || privateInstall?.changes || (backendKey && (pending.record.backendTarget !== backendKey
      || !isDeepStrictEqual(pending.record.backendAgents, expectedAgents)))
      || (options.select && options.select !== choices.select) || (options.placement && options.placement !== choices.placement)
      || (options.restore && options.restore !== choices.restore) || (options["install-only"] && !choices["install-only"])) {
      throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED");
    }
    const resumed: Options = { ...options, select: choices.select, "install-only": choices["install-only"],
      ...(choices.placement && { placement: choices.placement }), ...(choices.restore && { restore: choices.restore }) };
    const phases = {
      dependencies: messages.pluginProgressDependencies, sources: messages.pluginProgressSources,
      prepared: messages.pluginProgressPrepared, committed: messages.pluginProgressCommitted,
    };
    const resumeLines = [...preview, messages.pluginResume, target.project, task.progressPath, phases[pending.phase],
      pending.record.plugins.map(item => item.pluginId).join(", "), choices["install-only"] ? "--install-only" : "",
      choices.placement && "--placement " + choices.placement, choices.restore && "--restore " + choices.restore].filter(Boolean);
    if (prompter.isInteractive) {
      const interactiveResume = [
        interactiveHeader.join("\n"),
        [
          messages.pluginSectionFrontend,
          `${messages.pluginFrontendTarget}：${target.project}`,
          `${messages.pluginBackendResumeLabel}：${messages.pluginResume}`,
          `${phases[pending.phase]}`,
          `${messages.pluginPackFrontendLabel}：${pending.record.plugins.map(item => item.pluginId).join("、")}`,
          task.progressPath,
          ...(choices["install-only"] ? ["--install-only"] : []),
          ...(choices.placement ? [`--placement ${choices.placement}`] : []),
          ...(choices.restore ? [`--restore ${choices.restore}`] : []),
        ].join("\n"),
        ...(interactiveBackendPreview ? [interactiveBackendPreview.join("\n")] : []),
      ];
      prompter.note(interactiveResume.join("\n\n"), messages.pluginResumeTitle);
    } else process.stdout.write(resumeLines.join("\n") + "\n");
    if (!await confirm()) return;
    const result = await withInstallationLock(root, "workspace", signal, async () => {
      await revalidate();
      await privateInstall?.checkPreview();
      await reuseBackend();
      return withInstallationLock(target.project, "frontend", signal, async () => {
        await revalidate();
        const state = await task.recover();
        if (state !== "committed") return state;
        const next = { ...current, frontend: { ...current.frontend, [target.key]: pending.record } };
        // Re-evaluate all actual files, npm versions, ownership and instances. Never call apply for a committed layout.
        const verified = await planFrontend(target, archive, { select: choices.select, "install-only": true },
          messages, ctx.errors, prompter, false, [next, ...peers], backendKey, privateInstall?.agents);
        if (verified.changes || !isDeepStrictEqual(verified.plan.initial, pending.after)) throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED");
        await verified.plan.checkPreview();
        await task.verify();
        await revalidate();
        await store.save(next);
        await task.cleanup();
        return state;
      });
    });
    if (result === "preview") return await install(input, resumed, ctx, signal, prompter);
    if (prompter.isInteractive) {
      prompter.note(buildInstallSummary({
        root,
        messages,
        metadata,
        frontend: {
          project: target.project,
          changed: true,
          pluginIds: pending.record.plugins.map(item => item.pluginId),
          manualPluginIds: [],
          installOnly: Boolean(choices["install-only"]),
          resolvedDependencies: [],
        },
        ...(withBackend && backendTarget ? {
          backend: {
            project: backendTarget.project,
            ...(priorBackend?.plugin ? { skippedPlugin: priorBackend.plugin } : privateInstall ? { skippedPlugin: privateInstall.plugin } : {}),
          },
        } : {}),
      }), messages.pluginInstallSummaryTitle);
      prompter.outro(messages.pluginInstallOutro);
    } else {
      process.stdout.write(messages.pluginInstalled + " " + metadata.id + "\n");
    }
    return;
  }
  let frontend: Awaited<ReturnType<typeof planFrontend>> | undefined;
  if (withFrontend && frontendTarget) {
    const interactive = Boolean((process.stdin.isTTY || prompter.isInteractive) && !ctx.confirm && options["install-only"] !== false);
    frontend = await planFrontend(frontendTarget, archive, options, messages, ctx.errors, prompter, interactive, [current, ...peers], backendKey, privateInstall?.agents);
    preview.push(...frontend.preview);
  }
  if (prompter.isInteractive) {
    const sections = [
      interactiveHeader.join("\n"),
      ...(frontend ? [frontend.interactivePreview.join("\n")] : []),
      ...(interactiveBackendPreview ? [interactiveBackendPreview.join("\n")] : []),
    ];
    prompter.note(sections.join("\n\n"), messages.pluginInstallPreviewTitle);
  } else process.stdout.write(preview.join("\n") + "\n");
  signal.throwIfAborted();
  if (!installBackend && !privateInstall?.changes && !frontend?.changes && !cleanBackend) {
    if (prompter.isInteractive) prompter.info(messages.pluginNoChanges);
    else process.stdout.write(messages.pluginNoChanges + "\n");
    return;
  }
  if (!await confirm()) return;
  const installedLines: { kind: "info" | "success" | "warn"; text: string }[] = [];
  let backendOutcome: BackendInstallOutcome | undefined;
  let resolvedFrontendDeps: string[] = [];
  await withInstallationLock(root, "workspace", signal, async () => {
    const checkInputs = async () => {
      await revalidate();
      await task?.verify();
      await frontend?.plan.checkPreview();
    };
    await checkInputs();
    await reuseBackend();
    if (privateInstall && backendKey) {
      const key = backendKey;
      const runPrivate = () => privateInstall.apply(checkInputs, async additions => {
        const { current } = store;
        const privateBackend = { ...current.privateBackend, [key]: { ...current.privateBackend?.[key], ...additions } };
        await store.save({ ...current, privateBackend });
      }, { silent: prompter.isInteractive });
      const outcome = privateInstall.changes
        ? await withSpinner(prompter, messages.pluginSpinApplyBackend, messages.pluginSpinApplyBackendDone, runPrivate)
        : await runPrivate();
      if (privateInstall.changes) backendOutcome = outcome;
    }
    if (installBackend && backendKey) {
      const next = { ...current, backend: { ...current.backend, [backendKey]: { ...receipt, plugin: installBackend.plugin } } };
      backendOutcome = await withSpinner(
        prompter,
        messages.pluginSpinApplyBackend,
        messages.pluginSpinApplyBackendDone,
        () => installBackend.apply(checkInputs, () => store.save(next), { silent: prompter.isInteractive }),
      );
    }
    if (!frontend?.changes || !frontendTarget || !task) return;
    const target = frontendTarget;
    const next = store.current;
    const resolved = await withSpinner(
      prompter,
      messages.pluginSpinApplyFrontend,
      messages.pluginSpinApplyFrontendDone,
      () => withInstallationLock(target.project, "frontend", signal, async () => {
        await revalidate();
        return task.apply(frontend.plan, frontend.record, frontend.choices, revalidate,
          () => store.save({ ...next, frontend: { ...next.frontend, [target.key]: frontend.record } }), ctx.checkpoint, ctx.runPackages);
      }),
    );
    resolvedFrontendDeps = [...new Set(resolved)];
    if (resolvedFrontendDeps.length) installedLines.push({ kind: "info", text: resolvedFrontendDeps.join(", ") });
    for (const item of frontend.plan.items) {
      installedLines.push({
        kind: "info",
        text: messages.pluginInstalled + " " + item.pluginId + (item.reason ? "    " + messages.pluginManual : ""),
      });
    }
  });
  if (prompter.isInteractive) {
    prompter.note(buildInstallSummary({
      root,
      messages,
      metadata,
      ...(withFrontend && frontendTarget && frontend ? {
        frontend: {
          project: frontendTarget.project,
          changed: frontend.changes,
          pluginIds: frontend.plan.items.map(item => item.pluginId),
          manualPluginIds: frontend.plan.items.filter(item => Boolean(item.reason)).map(item => item.pluginId),
          installOnly: Boolean(frontend.choices["install-only"]),
          resolvedDependencies: resolvedFrontendDeps,
          packageManager: frontend.plan.npm.manager,
        },
      } : {}),
      ...(withBackend && backendTarget ? {
        backend: {
          project: backendTarget.project,
          ...(backendOutcome
            ? { outcome: backendOutcome }
            : priorBackend?.plugin
              ? { skippedPlugin: priorBackend.plugin }
              : privateInstall
                ? { skippedPlugin: privateInstall.plugin }
                : {}),
        },
      } : {}),
    }), messages.pluginInstallSummaryTitle);
    prompter.outro(messages.pluginInstallOutro);
  } else {
    for (const line of installedLines) process.stdout.write(line.text + "\n");
  }
}

function formatManualReason(reason: string, messages: Messages, errors: Record<string, string>) {
  const [code, ...rest] = reason.split(" ");
  if (code === "BUSINESS_PLUGIN_SPACE_UNKNOWN") return `${messages.pluginSpaceUnknown} [${code}]`;
  if (code && Object.hasOwn(errors, code)) {
    return `${errors[code]}${rest.length ? ` (${rest.join(" ")})` : ""} [${code}]`;
  }
  return reason;
}

function parsePlacementOverride(value: string, messages: Messages): BusinessPlacement {
  if (value === "none") return { type: "none" };
  const match = slotOverridePattern.exec(value);
  if (!match) throw new Error(messages.pluginInvalidPlacement);
  return { type: "plugin_slot", parentPluginId: match[1]!, slot: match[2]! };
}

type FrontendPlan = Awaited<ReturnType<typeof planBusinessBundleInstall>>;

async function adjustPlacements(
  plan: FrontendPlan, items: ReturnType<typeof readBusinessPluginArchive>["plugins"], messages: Messages, prompter: ScaffoldPrompter,
) {
  const placeable = plan.items.flatMap(({ pluginId, adjustable, preserve }, index) => {
    if (!adjustable) return [];
    const placement = items[index]!.source.placement;
    const unplaced = preserve || placement.type === "none";
    const hint = preserve ? messages.pluginKeepUnplaced : describePlacement(placement, messages);
    return [{ pluginId, hint, preserve, unplaced }];
  });
  if (!placeable.length) return;
  prompter.info(placeable.map(({ pluginId, hint }) => `${pluginId}：${hint}`).join("\n"));
  const mode = await prompter.select<"keep" | "adjust">({
    message: messages.pluginAdjustModeSelect,
    options: [
      { value: "keep", label: messages.pluginAdjustKeep },
      { value: "adjust", label: messages.pluginAdjustCustom },
    ],
    initialValue: "keep",
    fallbackPrompt: messages.pluginAdjust,
    parseFallback: answer => (answer ? "adjust" : "keep"),
  });
  if (mode === "keep") return;
  const overrides = new Map<string, BusinessPlacement>();
  const choices: string[] = [];
  for (const { pluginId, hint, preserve, unplaced } of placeable) {
    const slots = (await plan.placementSlots(pluginId, overrides)).filter(value => slotOverridePattern.test(value));
    if (!slots.length) prompter.info(format(messages.pluginNoCompatibleSlots, pluginId));
    if (unplaced && !slots.length) continue;
    const choice = await prompter.select<string>({
      message: format(messages.pluginAdjustItemSelect, pluginId),
      options: [
        preserve ? { value: "keep", label: hint } : { value: "keep", label: messages.pluginAdjustItemKeep, hint },
        ...slots.map(value => ({ value, label: value })),
        ...(!unplaced ? [{ value: "none", label: messages.pluginPlacementNoneOption }] : []),
      ],
      initialValue: "keep",
      fallbackPrompt: messages.pluginAdjust,
      parseFallback: () => "keep",
    });
    if (choice === "keep") continue;
    overrides.set(pluginId, parsePlacementOverride(choice, messages));
    choices.push(`${pluginId}=${choice}`);
  }
  return choices.join(",");
}

async function planFrontend(
  target: { key: string; project: string }, archive: ReturnType<typeof readBusinessPluginArchive>, options: Options, messages: Messages,
  errors: Record<string, string>, prompter: ScaffoldPrompter, interactive: boolean, records: InstallationRecord[], backendKey: string | undefined, agents?: string[],
) {
  const { metadata, plugins, resources, dependencies } = archive;
  const previous = records[0]!.frontend[target.key];
  const history = records.flatMap(record => (record.frontend[target.key]?.plugins ?? [])
    .map(plugin => ({ ...plugin, businessId: record.id })));
  const installed = new Set(previous?.plugins.map(item => item.pluginId));
  const optional = plugins.filter(plugin => !plugin.required).map(plugin => plugin.id);
  if (optional.length && (!interactive || !prompter.isInteractive || options.select !== undefined)) {
    if (prompter.isInteractive) prompter.info(`${messages.pluginOptionalItem}：${optional.join(", ")}`);
    else process.stdout.write(messages.pluginOptionalItem + "    " + optional.join(", ") + "\n");
  }
  const initialSelected = previous ? optional.filter(id => installed.has(id)) : [...optional];
  const initial = previous ? initialSelected.join(",") || "none" : "all";
  const parseSelectString = (raw: string) => {
    const value = raw.trim();
    const list = value === "all" ? optional : value === "none" ? [] : value.split(",").map(id => id.trim());
    if (list.some(id => !optional.includes(id))) {
      throw new Error(format(messages.pluginInvalidSelection, optional.join(", ") || messages.pluginNone));
    }
    return list;
  };
  let selected: string[];
  let choice: string;
  if (options.select !== undefined) {
    choice = options.select.trim();
    selected = parseSelectString(choice);
  } else if (interactive && optional.length) {
    const retained = prompter.isInteractive ? optional.filter(id => installed.has(id)) : [];
    const available = optional.filter(id => !retained.includes(id));
    if (retained.length) prompter.info(format(messages.pluginRetainedOptional, retained.join(", ")));
    const picked = available.length ? await prompter.multiselect<string>({
      message: messages.pluginSelectMulti,
      options: available.map(id => ({ value: id, label: id })),
      initialValues: initialSelected.filter(id => available.includes(id)),
      required: !plugins.some(item => item.required || installed.has(item.id)),
      fallbackPrompt: messages.pluginSelect,
      fallbackDefault: initial,
      parseFallback: parseSelectString,
    }) : [];
    selected = retained.length ? optional.filter(id => installed.has(id) || picked.includes(id)) : picked;
    choice = selected.length === optional.length ? "all" : selected.length === 0 ? "none" : selected.join(",");
  } else {
    choice = initial;
    selected = parseSelectString(choice);
  }
  const items = plugins.filter(item => item.required || installed.has(item.id) || selected.includes(item.id));
  const ids = items.map(item => item.id);
  if (!ids.length) throw new Error(messages.pluginSelect);
  const manual = options["install-only"] || (interactive && !options.restore && !options.placement
    && !await prompter.confirm({ message: messages.pluginOnly, initialValue: true, fallbackDefault: "y" }));
  const files = new Map<string, Uint8Array>();
  for (const item of items) for (const key of item.resources ?? []) files.set(key, resources.get(key)!);
  const packages = dependencies.filter(dep => !dep.plugins || dep.plugins.some(id => ids.includes(id)))
    .map(dep => ({ name: dep.name, range: dep.range ?? "*", ...(dep.plugins && { plugins: dep.plugins }) }));
  const planInstall = (restore: string[]) => withSpinner(
    prompter,
    messages.pluginSpinPlanFrontend,
    messages.pluginSpinPlanFrontendDone,
    () => planBusinessBundleInstall(target.project, metadata.id,
      items.map(item => ({ ...item.source, resources: item.resources ?? [] })), files, packages, history, restore),
  );
  let placement = options.placement;
  let initialPlan: FrontendPlan | undefined;
  if (interactive && !manual && !placement && !options.restore && items.some(item => item.source.placement.type !== "application")) {
    if (prompter.isInteractive) {
      initialPlan = await planInstall([]);
      placement = await adjustPlacements(initialPlan, items, messages, prompter);
    } else {
      for (const item of items) process.stdout.write(item.id + "    " + describePlacement(item.source.placement, messages) + "\n");
      placement = await prompter.text({ message: messages.pluginAdjust });
    }
  }
  const choices = placementOptions(placement, ids, messages);
  const restore = splitList(options.restore) ?? [];
  if (restore.some(id => !ids.includes(id))) throw new Error(format(messages.pluginInvalidRestore, ids.join(", ")));
  for (const [id, value] of choices) if (value !== "none") restore.push(id);
  const canRestore = new Set(items.filter(item => item.source.placement.type !== "none").map(item => item.id));
  for (const item of items) {
    const override = choices.get(item.id);
    if (manual) item.source.placement = { type: "none" };
    else if (override) {
      if (override !== "none" && item.source.placement.type === "application") throw new Error("BUSINESS_PLUGIN_SLOT_SOURCE_REQUIRED");
      item.source.placement = parsePlacementOverride(override, messages);
    }
  }
  const plan = initialPlan && !choices.size ? initialPlan : await planInstall(restore);
  const layout = path.posix.join(target.key, plan.layout);
  if (previous && previous.layout !== layout) {
    throw new Error("BUSINESS_PLUGIN_RELEASE_CHANGED", { cause: metadata.id + "    " + previous.layout + " → " + layout });
  }
  const shared = records.flatMap(record => Object.entries(record.frontend)
    .filter(([key, entry]) => entry.layout === layout && (record.id !== metadata.id || key !== target.key)).map(([key]) => record.id + "@" + key));
  const preview = [
    messages.pluginProject + "    " + target.project, messages.pluginLayoutScope + "    " + layout, messages.pluginLayoutImpact,
  ];
  const interactivePreview = [
    messages.pluginSectionFrontend,
    `${messages.pluginFrontendTarget}：${target.project}`,
    ...(previous ? [`${messages.pluginInstalledScope}：${previous.plugins.map(item => item.pluginId).join("、")}`] : []),
    `${messages.pluginLayoutScope}：${layout}`,
    ...(shared.length ? [`${messages.pluginPreviewSharedLayoutLabel}：${shared.join(", ")}`] : []),
    `${messages.pluginPreviewTipLabel}：${messages.pluginLayoutImpact}`,
  ];
  if (shared.length) {
    preview.push(messages.pluginSharedLayout + "    " + shared.join(", "));
  }
  for (const [i, item] of items.entries()) {
    const result = plan.items[i]!;
    const after = result.afterPluginId ? " (" + messages.pluginAfter + " " + result.afterPluginId + ")" : "";
    const action = !result.owner ? messages.pluginTarget : result.owner === metadata.id ? messages.pluginKeepSource : messages.pluginReuse;
    const interactiveAction = !result.owner
      ? messages.pluginTarget
      : result.owner === metadata.id
        ? `${messages.pluginKeepSource} · ${result.owner}`
        : `${messages.pluginReuseShort} · ${result.owner}`;
    interactivePreview.push("");
    interactivePreview.push(`• ${item.id}（${interactiveAction} → ${result.target}/）`);
    const details: string[] = [];
    if (result.preserve) {
      details.push(result.instances
        ? `${messages.pluginKeepInstances}：${result.instances}（${messages.pluginDisabled} ${result.disabled}）`
        : canRestore.has(item.id)
          ? `${messages.pluginKeepAbsent} --restore ${item.id}`
          : messages.pluginKeepAbsentManual);
    } else {
      details.push(`${messages.pluginPlacementLabel}：${describePlacement(item.source.placement, messages)}${after}${result.size ? `（${result.size}）` : ""}`);
    }
    details.push(...resourceSummary(messages, item.localization, []));
    if (result.reason) details.push(`⚠ ${messages.pluginManual}（${formatManualReason(result.reason, messages, errors)}）`);
    if (result.provides.length) details.push(`${messages.pluginProvides}：${result.provides.join(", ")}`);
    if (result.inject.length) details.push(`${messages.pluginInject}：${result.inject.join(", ")}`);
    if (!manual && result.slots) details.push(`${messages.pluginSlots}：${result.slots.map(slot => "--placement " + item.id + "=" + slot).join(", ")}`);
    for (const key of item.resources ?? []) details.push(`${key} → ${plan.mappings.get(key)}`);
    for (const line of details) interactivePreview.push(`  ${line}`);

    preview.push([action, result.owner, result.target + "/"].filter(Boolean).join("    "));
    if (result.preserve) {
      preview.push(result.instances
        ? messages.pluginKeepInstances + "    " + result.instances + "    " + messages.pluginDisabled + " " + result.disabled
        : canRestore.has(item.id)
          ? messages.pluginKeepAbsent + "    --restore " + item.id
          : messages.pluginKeepAbsentManual);
    } else preview.push(describePlacement(item.source.placement, messages) + after + (result.size ? "    " + result.size : ""));
    preview.push(...resourceSummary(messages, item.localization, []));
    if (result.reason) {
      preview.push(messages.pluginManual + "    " + formatManualReason(result.reason, messages, errors));
    }
    if (result.provides.length) preview.push(messages.pluginProvides + "    " + result.provides.join(", "));
    if (result.inject.length) preview.push(messages.pluginInject + "    " + result.inject.join(", "));
    if (!manual && result.slots) preview.push(messages.pluginSlots + "    " + result.slots.map(slot => "--placement " + item.id + "=" + slot).join(", "));
    for (const key of item.resources ?? []) preview.push(key + " → " + plan.mappings.get(key));
  }
  if (plan.npm.packages.length || plan.npm.changes) {
    interactivePreview.push("");
    if (plan.npm.packages.length) {
      interactivePreview.push(`${messages.pluginPreviewDepsLabel}：`);
      for (const pkg of plan.npm.packages) {
        interactivePreview.push(`  • ${pkg.name}@${pkg.required}（${pkg.declared ?? messages.pluginAdd} / ${pkg.installed ?? messages.pluginMissing}）`);
      }
    }
    if (plan.npm.changes) {
      interactivePreview.push(`${messages.pluginPreviewTipLabel}：${plan.npm.manager} · ${messages.pluginManagerEffects}`);
    }
  }
  for (const pkg of plan.npm.packages) preview.push([pkg.name + "@" + pkg.required,
    pkg.declared ?? messages.pluginAdd, pkg.installed ?? messages.pluginMissing].join("    "));
  if (plan.npm.changes) preview.push(plan.npm.manager + "    " + messages.pluginManagerEffects);
  const installedPlugins = new Map(previous?.plugins.map(plugin => [plugin.pluginId, plugin]));
  for (const [i, item] of plan.items.entries()) {
    const { pluginId, layoutStatus, files, resources, dependencies, owner } = item;
    installedPlugins.set(pluginId, {
      pluginId, layoutStatus, required: items[i]!.required, files, resources, dependencies,
      ...(owner && owner !== metadata.id && { sharedFrom: owner }),
    });
  }
  const backendTarget = backendKey ?? previous?.backendTarget;
  const backendAgents = mergeBackendAgents(previous, backendKey, agents);
  const record: InstalledFrontend = {
    version: metadata.version, status: "installed", layout, plugins: [...installedPlugins.values()],
    ...(backendTarget && { backendTarget }), ...(backendAgents && { backendAgents }),
  };
  const choicesForRetry = { select: choice, "install-only": Boolean(manual), ...(placement && { placement }), ...(options.restore && { restore: options.restore }) };
  return { preview, interactivePreview, plan, record, choices: choicesForRetry, changes: plan.changes || !isDeepStrictEqual(previous, record) };
}

function mergeBackendAgents(
  previous: InstalledFrontend | undefined,
  backendKey: string | undefined,
  agents: readonly string[] | undefined,
) {
  if (!backendKey) return previous?.backendAgents;
  const existing = previous?.backendTarget === backendKey ? previous.backendAgents ?? [] : [];
  const merged = agents ? [...new Set([...existing, ...agents])].sort() : existing;
  return merged.length ? merged : undefined;
}
