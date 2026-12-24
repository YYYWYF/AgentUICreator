import { lstatSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { backendName } from "./backend-plugin-process.js";
import { PluginInputError } from "./plugin-input.js";
import { resolvePrompter, type Ask, type ScaffoldPrompter } from "./prompts.js";

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

const text = z.string().trim().min(1);
const backendVersion = z.string().regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u);
const dependency = text.refine(value => !/^-/u.test(value) && !/[\r\n\0]/u.test(value));
export const backendDefinition = z.strictObject({
  project: text, source: text.optional(), name: backendName.optional(),
  version: backendVersion.optional(), dependencies: z.array(dependency).optional(),
});
export type BackendDefinition = z.infer<typeof backendDefinition>;
type Messages = typeof zhCN.scaffold;
type SourceOptions = { ask?: Ask | ScaffoldPrompter; messages: Messages };
const invalid = "BUSINESS_PLUGIN_BACKEND_SOURCE";

function nameIssue(value: string, messages: Messages) {
  if (backendName.safeParse(value).success) return;
  const suggestion = value.replace(/ +/gu, "-");
  return backendName.safeParse(suggestion).success
    ? messages.pluginBackendNameInvalid + " " + format(messages.pluginIdSuggestion, suggestion)
    : messages.pluginBackendNameInvalid;
}

function versionIssue(value: string, messages: Messages) {
  if (backendVersion.safeParse(value).success) return;
  const suggestion = value + ".0";
  return backendVersion.safeParse(suggestion).success
    ? messages.pluginBackendVersionInvalid + " " + format(messages.pluginIdSuggestion, suggestion)
    : messages.pluginBackendVersionInvalid;
}

function dependencyIssue(value: string, messages: Messages) {
  // Keep full PEP 508 parsing in the backend. Never echo a potentially credentialed dependency URL.
  const parsed = dependency.safeParse(value);
  if (!parsed.success) return messages.pluginBackendDependencyInvalid;
  const name = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?/u.exec(parsed.data);
  if (!name) return messages.pluginBackendDependencyInvalid;
  const rest = parsed.data.slice(name[0].length).trimStart();
  if (rest && !/^(?:(?:\[|;|@)\s*\S|\(\s*(?:~=|===?|!=|<=?|>=?)\s*[^\s=<>!~]|(?:~=|===?|!=|<=?|>=?)\s*[^\s=<>!~])/u.test(rest)) {
    return messages.pluginBackendDependencyInvalid;
  }
}

/** Check explicit pack flags before exporting either module. */
export function validateBackendFields(fields: Pick<BackendDefinition, "name" | "version" | "dependencies">, messages: Messages) {
  const issue = (fields.name !== undefined && nameIssue(fields.name, messages))
    || (fields.version !== undefined && versionIssue(fields.version, messages));
  if (issue) throw new PluginInputError(invalid, issue);
  for (const value of fields.dependencies ?? []) {
    const detail = dependencyIssue(value, messages);
    if (detail) throw new PluginInputError(invalid, detail);
  }
}

// Discovery hints only. The backend owns asset selection and validates explicit sources.
export const backendAssetDirectories = new Set(["prompt", "tool", "mcp", "skill", "subagent", "middleware", "interrupt", "agent_params", "retriever", "long_term_memory"]);
async function candidates(project: string) {
  const choices: string[] = [];
  async function scan(folder: string, depth: number) {
    const files = await readdir(folder, { withFileTypes: true });
    const marker = (name: string) => files.some(item => item.name === name && item.isFile());
    if (marker("plugin.yaml") || files.some(item => item.isDirectory() && backendAssetDirectories.has(item.name))) {
      choices.push(path.relative(project, folder).split(path.sep).join("/") || ".");
      return;
    }
    const before = choices.length;
    if (depth < 2) for (const item of files) {
      if (!item.isDirectory() || item.name.startsWith(".") || ["node_modules", "__pycache__", "venv", "dist"].includes(item.name)) continue;
      if (depth === 0 || ["agent", "agents", "plugin"].includes(path.basename(folder))) {
        await scan(path.join(folder, item.name), depth + 1);
      }
    }
    if (choices.length === before && marker("config.yaml")) choices.push(path.relative(project, folder).split(path.sep).join("/") || ".");
  }
  await scan(project, 0);
  return choices.sort();
}

/** Keep saved choices portable and reject traversal through a symlink or junction. */
function sourceIssue(project: string, source: string): keyof Messages | undefined {
  if (!source.trim()) return "pluginBackendSourceRequired";
  const parts = source.split(/[\\/]/u);
  if (path.win32.isAbsolute(source) || source.includes(":") || parts.includes("..")) return "pluginSourceRelative";
  let folder = project;
  for (const part of parts) {
    folder = path.join(folder, part);
    try {
      const info = lstatSync(folder);
      if (info.isSymbolicLink()) return "pluginSourceLink";
      if (!info.isDirectory()) return "pluginSourceMissing";
    } catch {
      return "pluginSourceMissing";
    }
  }
  return undefined;
}

export async function resolveBackendSource(project: string, prior: BackendDefinition, options?: SourceOptions) {
  const prompter = options?.ask ? resolvePrompter(options.ask) : undefined;
  let source = prior.source;
  if (!source || prompter) {
    const choices = await candidates(project);
    if (source && !choices.includes(source)) {
      if (options && prompter?.isInteractive) prompter.warn(`${options.messages.pluginReselect}（${source}）`);
      else if (options && prompter) process.stdout.write(options.messages.pluginReselect + "    " + source + "\n");
      source = undefined;
    }
    if (options && prompter) {
      const initial = source ? String(choices.indexOf(source) + 1) : !prior.source && choices.length === 1 ? "1" : undefined;
      const enterSource = () => prompter.text({
        message: options.messages.pluginBackendSourceCustom,
        placeholder: "agents/my_agent",
        validate(value) {
          const issue = sourceIssue(project, value);
          return issue && options.messages[issue];
        },
      });
      if (prompter.isInteractive && choices.length) {
        const picked = await prompter.select<string>({
          message: options.messages.pluginBackendSourceSelect,
          options: [
            ...choices.map(name => ({ value: name, label: name })),
            { value: "__custom__", label: options.messages.pluginBackendSourceCustom },
          ],
          initialValue: source ?? (!prior.source && choices.length === 1 ? choices[0] : undefined),
          fallbackPrompt: options.messages.pluginBackendSource,
          fallbackDefault: initial,
          parseFallback: answer => answer,
        });
        source = picked === "__custom__" ? await enterSource() : picked;
      } else if (prompter.isInteractive) {
        source = await enterSource();
      } else {
        choices.forEach((name, i) => process.stdout.write(String(i + 1) + ". " + name + "\n"));
        const answer = await prompter.ask(options.messages.pluginBackendSource, initial);
        source = /^\d+$/u.test(answer) ? choices[Number(answer) - 1] : answer;
      }
    } else if (choices.length === 1) source = choices[0];
    if (!source) {
      if (options) throw new PluginInputError(invalid, format(options.messages.pluginBackendSourceChoice, choices.join(", ") || options.messages.pluginNone));
      throw new Error(invalid, { cause: choices.join(", ") });
    }
  }
  const issue = sourceIssue(project, source);
  if (issue) {
    if (options) throw new PluginInputError(invalid, "--backend-source " + options.messages[issue]);
    throw new Error(invalid);
  }
  const folder = path.join(project, source.replaceAll("\\", "/"));
  const plugin = (await lstat(path.join(folder, "plugin.yaml")).catch(() => undefined))?.isFile();
  const basename = path.basename(folder);
  const selected = { ...prior, source: path.relative(project, folder).split(path.sep).join("/") || "." };
  if (options && prompter) {
    const { messages } = options;
    const defaults = !prior.source || prior.source === selected.source ? prior : undefined;
    const defaultName = defaults?.name ?? (!plugin && backendName.safeParse(basename).success ? basename : undefined);
    const defaultVersion = defaults?.version ?? (plugin ? undefined : "0.1.0");
    const defaultDeps = defaults?.dependencies ?? [];
    const canSkip = prompter.isInteractive && (Boolean(plugin) || Boolean(defaultName));
    let customizeBackend = !canSkip;
    if (canSkip) {
      const summary = plugin && !defaultName && !defaultVersion && !defaultDeps.length
        ? messages.pluginBackendMetaUseManifest
        : [defaultName, defaultVersion, defaultDeps.length ? defaultDeps.join(", ") : undefined].filter(Boolean).join(" · ");
      const metaChoice = await prompter.select<"skip" | "edit">({
        message: messages.pluginBackendMetaSelect,
        options: [
          { value: "skip", label: messages.pluginBackendMetaSkip, hint: summary },
          { value: "edit", label: messages.pluginBackendMetaEdit, hint: messages.pluginBackendMetaEditHint },
        ],
        initialValue: "skip",
        fallbackPrompt: messages.pluginBackendMetaSelect,
        fallbackDefault: "skip",
        parseFallback: answer => (answer === "edit" ? "edit" : "skip"),
      });
      customizeBackend = metaChoice === "edit";
      if (!customizeBackend) {
        selected.name = defaultName;
        selected.version = defaultVersion;
        selected.dependencies = [...defaultDeps];
        prompter.info(format(messages.pluginBackendMetaSkipHint, summary));
      }
    }
    if (customizeBackend) {
      const readField = async (message: string, defaultValue: string | undefined, validate: (value: string) => string | undefined) => {
        const value = await prompter.text({ message, defaultValue, validate });
        // Piped input has no interactive retry. Stop before consuming the next answer.
        const issue = validate(value);
        if (issue) throw new PluginInputError(invalid, issue);
        return value;
      };
      const hasFallbackName = Boolean(plugin) || backendName.safeParse(basename).success;
      selected.name = await readField(messages.pluginBackendName, defaultName,
        value => value ? nameIssue(value, messages) : hasFallbackName ? undefined : messages.pluginBackendNameRequired) || undefined;
      selected.version = await readField(messages.pluginBackendVersion, defaultVersion,
        value => value ? versionIssue(value, messages) : undefined) || undefined;
      selected.dependencies = [];
      for (;;) {
        const value = await readField(messages.pluginBackendDependency, defaultDeps[selected.dependencies.length],
          input => !input || input === "-" ? undefined : dependencyIssue(input, messages));
        if (!value || value === "-") break;
        selected.dependencies.push(value);
      }
    }
  }
  const result = backendDefinition.safeParse(selected);
  if (!result.success) throw new Error(invalid);
  if (!plugin && !selected.name && !backendName.safeParse(basename).success) {
    if (options) throw new PluginInputError(invalid, options.messages.pluginBackendNameRequired);
    throw new Error(invalid);
  }
  return { folder, options: result.data };
}
