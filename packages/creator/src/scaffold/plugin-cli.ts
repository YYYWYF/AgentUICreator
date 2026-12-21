import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { exportBusinessPlugins, planBusinessBundleInstall, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import { z } from "zod";
import { exportBackendPlugin, planBackendPluginInstall, type BackendPluginDependencies } from "./backend-plugin-adapter.js";
import { authoringPrompt, choosePlacement, createPlugin, describePlacement, resourceSummary } from "./plugin-authoring.js";
import { choosePackage, type Ask } from "./plugin-definition.js";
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
  confirm?: (question: string, signal: AbortSignal) => Promise<boolean>;
}

function parsePluginArgs(args: string[]) {
  return parseArgs({ args, allowPositionals: true, options: {
    id: { type: "string" }, out: { type: "string" }, locale: { type: "string" },
    name: { type: "string" }, release: { type: "string" }, python: { type: "string" },
    "backend-archive": { type: "string" }, "backend-project": { type: "string" },
    template: { type: "string" }, npm: { type: "string" }, export: { type: "string" }, placement: { type: "string" },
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
    if ((action !== "pack" && values.optional) || (action !== "install" && (values.select || values["install-only"]))
      || (action === "create" && values.placement) || (values.placement && values["install-only"])) throw new Error(messages.pluginHelp);
    if (action === "create") {
      if (values.id || values.name || values.release || values.out || values.python || values["backend-archive"] || values["backend-project"]) {
        throw new Error(messages.pluginHelp);
      }
      await createPlugin(await frontendRoot(context.root), input, values, prompt.ask, messages, abort.signal);
    } else if (action === "pack") await pack(input, values, context, abort.signal, prompt.ask);
    else if (action === "install" && input) await install(input, values, context, abort.signal, prompt.ask);
    else throw new Error(messages.pluginHelp);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = pluginErrorCode(error);
    const errors: Record<string, string> = locale.pluginErrors;
    if (!Object.hasOwn(errors, code)) throw error;
    const detail = error.cause instanceof AggregateError ? error.cause.message
      : ["BUSINESS_PLUGIN_TOOL_UNAVAILABLE", "BUSINESS_PLUGIN_LOCALE_INVALID", "BUSINESS_PLUGIN_RESOURCE_INVALID", "BUSINESS_PLUGIN_DEPENDENCY_CONFLICT"].includes(code) ? error.cause : undefined;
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

function placementOptions(input: string | undefined, ids: string[]) {
  const choices = new Map<string, string>();
  if (input) for (const token of input.split(",")) {
    const [id, value, extra] = token.includes("=") ? token.split("=") : [ids.length === 1 ? ids[0] : undefined, token];
    if (!id || !ids.includes(id) || !value || extra !== undefined || choices.has(id)) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    choices.set(id, value);
  }
  return choices;
}

async function pack(input: string | undefined, options: Options, ctx: Context, signal: AbortSignal, ask: Ask) {
  const { root, messages } = ctx;
  const interactive = !input && !options.id && !options.name && !options.release && !options["backend-archive"] && !options["backend-project"];
  const selection = interactive ? await choosePackage(root, () => frontendRoot(root), ask, messages) : undefined;
  const definition = selection?.value;
  const ids = definition?.frontend?.plugins.map(item => item.id) ?? input?.split(",") ?? [];
  const optional = new Set(definition?.frontend?.plugins.filter(item => !item.required).map(item => item.id) ?? options.optional?.split(",") ?? []);
  if ([...optional].some(id => !ids.includes(id)) || (interactive && options.optional)) throw new Error(messages.pluginHelp);
  const id = definition?.id ?? options.id;
  const name = definition?.name ?? options.name;
  const release = definition?.version ?? options.release;
  const archive = definition?.backend && "archive" in definition.backend ? definition.backend.archive : options["backend-archive"];
  const project = definition?.backend && "project" in definition.backend ? definition.backend.project : options["backend-project"];
  const { out } = options;
  if (!id || (archive && project) || (options.python && !project) || (ids.length === 1 && input && (options.name || options.release))) {
    throw new Error(messages.pluginHelp);
  }
  validateBusinessId(id);
  let plugin: Parameters<typeof packBusinessPlugin>[1];
  const overrides = new Map<string, BusinessPlacement>();
  if (ids.length) {
    const choices = placementOptions(options.placement, ids);
    const exported = await exportBusinessPlugins(await frontendRoot(root), ids, id);
    for (const item of exported) {
      const instance = item.composition.instances[0]!;
      const key = instance.pluginId;
      process.stdout.write(key + "    " + (optional.has(key) ? messages.pluginOptionalItem : messages.pluginRequiredItem) + "\n");
      const override = await choosePlacement(item, messages, ask, choices.get(key), interactive, selection?.priorPlacement(key));
      if (override) {
        overrides.set(key, override);
        instance.placement = override;
        process.stdout.write(describePlacement(override, messages) + "\n");
      }
      const lines = resourceSummary(messages, item.manifest.plugins[0].localization, item.dependencies.dependencies, item.missing);
      for (const line of lines) process.stdout.write(line + "\n");
    }
    const bundle = assembleFrontend(exported, optional);
    plugin = { ...bundle, name: name ?? bundle.name, version: release ?? bundle.version };
  } else {
    if (!name || !release || !(archive || project) || options.placement) throw new Error(messages.pluginHelp);
    plugin = { name, version: release };
  }
  if (out === undefined && /[<>:"/\\|?*]/u.test(plugin.version)) throw new Error(messages.pluginInvalidFilenameVersion);
  const output = path.resolve(root, out ?? `${id}-${plugin.version}.zip`);
  let save = false;
  if (selection) {
    process.stdout.write([id, plugin.name, plugin.version, ids.join(","), archive ?? project, output].filter(Boolean).join("    ") + "\n");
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
  if (save && selection) await selection.save(overrides);
}

async function install(input: string, options: Options, ctx: Context, signal: AbortSignal, ask: Ask) {
  const { root, messages } = ctx;
  if (options.id || options.out || options.name || options.release || options["backend-archive"]) {
    throw new Error(messages.pluginHelp);
  }
  const archive = readBusinessPluginArchive(await readFile(path.resolve(root, input)));
  const { metadata, source, backend } = archive;
  if (!backend && (options.python || options["backend-project"])) throw new Error(messages.pluginHelp);
  const layout = await readWorkspace(root);
  const preview = [metadata.name + " " + metadata.version + "    " + metadata.id + "    " + metadata.publisher.name];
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
  let plan: Awaited<ReturnType<typeof planBusinessBundleInstall>> | undefined;
  if (source) {
    const target = layout ? await projectDirectory(root, layout.frontend?.directory) : root;
    const frontend = await planFrontend(target, archive, options, messages, ask, Boolean(process.stdin.isTTY && !ctx.confirm));
    plan = frontend.plan;
    preview.push(...frontend.preview);
  } else if (options.select || options["install-only"] || options.placement) throw new Error(messages.pluginHelp);
  process.stdout.write(preview.join("\n") + "\n");
  signal.throwIfAborted();
  const confirmed = ctx.confirm ? await ctx.confirm(messages.pluginConfirm, signal) : /^y(es)?$/iu.test(await ask(messages.pluginConfirm));
  if (!confirmed) {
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
    const resolved = await plan.apply();
    if (resolved.length) process.stdout.write(resolved.join(", ") + "\n");
    for (const item of plan.items) {
      process.stdout.write(messages.pluginInstalled + " " + item.pluginId + (item.reason ? "    " + messages.pluginManual : "") + "\n");
    }
  }
}

async function planFrontend(
  target: string, archive: ReturnType<typeof readBusinessPluginArchive>, options: Options, messages: Messages, ask: Ask, interactive: boolean,
) {
  const { metadata, plugins, resources, dependencies } = archive;
  const optional = plugins.filter(plugin => !plugin.required).map(plugin => plugin.id);
  if (optional.length) process.stdout.write(messages.pluginOptionalItem + "    " + optional.join(", ") + "\n");
  const choice = options.select ?? (interactive && optional.length ? await ask(messages.pluginSelect, "all") : "all");
  const selected = choice === "all" ? optional : choice === "none" ? [] : choice.split(",");
  if (selected.some(id => !optional.includes(id))) throw new Error(messages.pluginSelect);
  const items = plugins.filter(item => item.required || selected.includes(item.id));
  const ids = items.map(item => item.id);
  if (!ids.length) throw new Error(messages.pluginSelect);
  const manual = options["install-only"] || (interactive && plugins.length > 1 && !options.placement
    && /^y(es)?$/iu.test(await ask(messages.pluginOnly, "n")));
  let placement = options.placement;
  if (interactive && !manual && !placement && plugins.length > 1) {
    for (const item of items) process.stdout.write(item.id + "    " + describePlacement(item.source.placement, messages) + "\n");
    placement = await ask(messages.pluginAdjust);
  }
  const choices = placementOptions(placement, ids);
  const files = new Map<string, Uint8Array>();
  for (const item of items) {
    for (const key of item.resources ?? []) files.set(key, resources.get(key)!);
    const override = choices.get(item.id);
    if (manual || override === "none") item.source.placement = { type: "none" };
    else if (override) {
      const match = /^([a-z0-9-]+)\.([\w-]+)$/u.exec(override);
      if (!match) throw new Error(messages.pluginChoosePlacement);
      item.source.placement = { type: "plugin_slot", parentPluginId: match[1]!, slot: match[2]! };
    }
  }
  const packages = dependencies.filter(dep => !dep.plugins || dep.plugins.some(id => ids.includes(id)))
    .map(({ name, range }) => ({ name, range: range ?? "*" }));
  const plan = await planBusinessBundleInstall(target, metadata.id, items.map(item => item.source), files, packages);
  const preview: string[] = [];
  preview.push(messages.pluginProject + "    " + target);
  for (const [i, item] of items.entries()) {
    const result = plan.items[i]!;
    const after = result.afterPluginId ? " (" + messages.pluginAfter + " " + result.afterPluginId + ")" : "";
    preview.push(messages.pluginTarget + "    " + result.target + "/",
      describePlacement(item.source.placement, messages) + after + (result.size ? "    " + result.size : ""),
      ...resourceSummary(messages, item.localization, []));
    if (result.reason) {
      const reason = result.reason === "BUSINESS_PLUGIN_SPACE_UNKNOWN" ? messages.pluginSpaceUnknown : result.reason;
      preview.push(messages.pluginManual + "    " + reason);
    }
    if (result.provides.length) preview.push("provides    " + result.provides.join(", "));
    if (result.inject.length) preview.push("inject    " + result.inject.join(", "));
    if (!manual && result.slots) preview.push(messages.pluginSlots + "    " + result.slots.map(slot => "--placement " + item.id + "=" + slot).join(", "));
    for (const key of item.resources ?? []) preview.push(key + " → " + plan.mappings.get(key));
  }
  for (const pkg of plan.npm.packages) preview.push([pkg.name + "@" + pkg.required,
    pkg.declared ?? messages.pluginAdd, pkg.installed ?? messages.pluginMissing].join("    "));
  if (plan.npm.changes) preview.push(plan.npm.manager + "    " + messages.pluginManagerEffects);
  return { preview, plan };
}
