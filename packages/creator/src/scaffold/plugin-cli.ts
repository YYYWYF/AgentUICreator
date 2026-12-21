import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { exportBusinessPlugin, planBusinessPluginInstall } from "@za38.03/agent-ui-creator/project/dev";
import { z } from "zod";
import { exportBackendPlugin, planBackendPluginInstall, type BackendPluginDependencies } from "./backend-plugin-adapter.js";
import { authoringPrompt, choosePlacement, createPlugin, describePlacement, resourceSummary } from "./plugin-authoring.js";
import { choosePackage, type Ask } from "./plugin-definition.js";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { packBusinessPlugin, readBusinessPluginArchive, validateBusinessId, type BackendArchive } from "./plugin-archive.js";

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
  confirm?: (question: string, signal: AbortSignal) => Promise<boolean>;
}

function parsePluginArgs(args: string[]) {
  return parseArgs({ args, allowPositionals: true, options: {
    id: { type: "string" }, out: { type: "string" }, locale: { type: "string" },
    name: { type: "string" }, release: { type: "string" }, python: { type: "string" },
    "backend-archive": { type: "string" }, "backend-project": { type: "string" },
    template: { type: "string" }, npm: { type: "string" }, export: { type: "string" }, placement: { type: "string" },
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
  const [action, input] = positionals;
  if (positionals.length > 2 || input === "" || Object.values(values).some(v => typeof v === "string" && !v.trim())) {
    throw new Error(messages.pluginHelp);
  }
  const context = {
    ...dependencies, root: dependencies.root ?? process.cwd(), messages,
    ...(values.python && { explicitPython: values.python.trim() }),
  };
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  const prompt = authoringPrompt(abort.signal, messages);
  try {
    if (action !== "create" && (values.template || values.npm || values.export)) throw new Error(messages.pluginHelp);
    if (action !== "pack" && values.placement) throw new Error(messages.pluginHelp);
    if (action === "create") {
      if (values.id || values.name || values.release || values.out || values.python || values["backend-archive"] || values["backend-project"]) {
        throw new Error(messages.pluginHelp);
      }
      await createPlugin(await frontendRoot(context.root), input, values, prompt.ask, messages, abort.signal);
    } else if (action === "pack") await pack(input, values, context, abort.signal, prompt.ask);
    else if (action === "install" && input) await install(input, values, context, abort.signal);
    else throw new Error(messages.pluginHelp);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = pluginErrorCode(error);
    const errors: Record<string, string> = locale.pluginErrors;
    if (!Object.hasOwn(errors, code)) throw error;
    const detail = error.cause instanceof AggregateError ? error.cause.message
      : code === "BUSINESS_PLUGIN_TOOL_UNAVAILABLE" || code === "BUSINESS_PLUGIN_LOCALE_INVALID" ? error.cause : undefined;
    throw new Error(`${errors[code]}${detail ? ` (${detail})` : ""} [${code}]`, { cause: error });
  } finally {
    prompt.close();
    process.off("SIGINT", stop);
  }
}

type Context = PluginDependencies & { root: string; messages: Messages };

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

async function projectDirectory(root: string, directory: string | undefined) {
  if (directory === undefined) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  const target = path.resolve(root, directory);
  const stat = await lstat(target).catch(() => undefined);
  if (!stat?.isDirectory()) throw new Error("BUSINESS_PLUGIN_TARGET_REQUIRED");
  return target;
}

async function frontendRoot(root: string) {
  const layout = await readWorkspace(root);
  return layout ? projectDirectory(root, layout.frontend?.directory) : root;
}

async function pack(input: string | undefined, options: Options, ctx: Context, signal: AbortSignal, ask: Ask) {
  const { root, messages } = ctx;
  const interactive = !input && !options.id && !options.name && !options.release && !options["backend-archive"] && !options["backend-project"];
  const selection = interactive ? await choosePackage(root, () => frontendRoot(root), ask, messages) : undefined;
  const definition = selection?.value;
  const selected = selection?.pluginId ?? input;
  const id = definition?.id ?? options.id;
  const name = definition?.name ?? options.name;
  const release = definition?.version ?? options.release;
  const archive = definition?.backend && "archive" in definition.backend ? definition.backend.archive : options["backend-archive"];
  const project = definition?.backend && "project" in definition.backend ? definition.backend.project : options["backend-project"];
  const { out } = options;
  if (!id || (archive && project) || (options.python && !project) || (input && (options.name || options.release))) {
    throw new Error(messages.pluginHelp);
  }
  validateBusinessId(id);
  let plugin: Parameters<typeof packBusinessPlugin>[1];
  let override: Awaited<ReturnType<typeof choosePlacement>>;
  if (selected) {
    const exported = await exportBusinessPlugin(await frontendRoot(root), selected);
    override = await choosePlacement(exported, messages, ask, options.placement, interactive, selection?.priorPlacement);
    const instance = exported.composition.instances[0]!;
    if (override) instance.placement = override;
    if (override) process.stdout.write(describePlacement(override, messages) + "\n");
    const lines = resourceSummary(messages, exported.manifest.plugins[0].localization, exported.dependencies.dependencies, exported.missing);
    for (const line of lines) process.stdout.write(line + "\n");
    plugin = { ...exported, name: name ?? exported.name, version: release ?? exported.version };
  } else {
    if (!name || !release || !(archive || project) || options.placement) throw new Error(messages.pluginHelp);
    plugin = { name, version: release };
  }
  if (out === undefined && /[<>:"/\\|?*]/u.test(plugin.version)) throw new Error(messages.pluginInvalidFilenameVersion);
  const output = path.resolve(root, out ?? `${id}-${plugin.version}.zip`);
  let save = false;
  if (selection) {
    process.stdout.write([id, plugin.name, plugin.version, selected, archive ?? project, output].filter(Boolean).join("    ") + "\n");
    if (!/^y(es)?$/iu.test(await ask(messages.pluginPackConfirm))) {
      process.stdout.write(messages.pluginCancelled + "\n");
      return;
    }
    save = /^y(es)?$/iu.test(await ask(messages.pluginSave));
  }
  let backend: BackendArchive | undefined;
  if (archive) backend = { name: path.basename(archive), bytes: await readFile(path.resolve(root, archive)) };
  if (project) backend = await exportBackendPlugin(await projectDirectory(root, project), signal, ctx);
  signal.throwIfAborted();
  await writeFile(output, packBusinessPlugin(id, plugin, backend, definition?.publisher.name), { flag: "wx" });
  process.stdout.write(`${messages.pluginPacked} ${plugin.name} ${plugin.version}\n${output}\n`);
  if (save && selection) await selection.save(override);
}

async function confirmInstall(question: string, signal: AbortSignal) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(question, { signal });
    return /^(y|yes)$/iu.test(answer.trim());
  } finally {
    prompt.close();
  }
}

async function install(input: string, options: Options, ctx: Context, signal: AbortSignal) {
  const { root, messages } = ctx;
  if (options.id || options.out || options.name || options.release || options["backend-archive"]) {
    throw new Error(messages.pluginHelp);
  }
  const { metadata, source, backend, localization, dependencies } = readBusinessPluginArchive(await readFile(path.resolve(root, input)));
  if (!backend && (options.python || options["backend-project"])) throw new Error(messages.pluginHelp);
  const layout = await readWorkspace(root);
  const preview = [`${metadata.name} ${metadata.version}    ${metadata.id}`];
  let installBackend: (() => Promise<void>) | undefined;
  if (backend) {
    const load = await planBackendPluginInstall(backend, ctx);
    // Outside a workspace, a combined package has no implicit backend target.
    const standalone = !layout && !source ? "." : undefined;
    const directory = options["backend-project"] ?? layout?.backend?.directory ?? standalone;
    const target = await projectDirectory(root, directory);
    preview.push(`${messages.pluginBackendTarget}    ${target}    (${backend.name})`, messages.pluginBackendEffects);
    installBackend = () => load(target, signal);
  }
  let plan: Awaited<ReturnType<typeof planBusinessPluginInstall>> | undefined;
  if (source) {
    const target = layout ? await projectDirectory(root, layout.frontend?.directory) : root;
    plan = await planBusinessPluginInstall(target, source);
    const after = plan.afterPluginId ? ` (${messages.pluginAfter} ${plan.afterPluginId})` : "";
    preview.push(
      `${messages.pluginProject}    ${target}`,
      `${messages.pluginTarget}    ${plan.target}/`,
      describePlacement(source.placement, messages) + after,
      ...resourceSummary(messages, localization, dependencies),
    );
  }
  process.stdout.write(preview.join("\n") + "\n");
  signal.throwIfAborted();
  if (!await (ctx.confirm ?? confirmInstall)(messages.pluginConfirm, signal)) {
    process.stdout.write(messages.pluginCancelled + "\n");
    return;
  }
  signal.throwIfAborted();
  if (installBackend) {
    await installBackend();
    process.stdout.write(messages.pluginBackendLoaded + "\n");
  }
  if (plan && source) {
    signal.throwIfAborted();
    await plan.apply();
    process.stdout.write(`${messages.pluginInstalled} ${source.pluginId}\n`);
  }
}
