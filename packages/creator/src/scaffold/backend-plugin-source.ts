import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { backendName } from "./backend-plugin-process.js";
import { resolvePrompter, type Ask, type ScaffoldPrompter } from "./prompts.js";

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

const text = z.string().trim().min(1);
export const backendDefinition = z.strictObject({
  project: text, source: text.optional(), name: backendName.optional(),
  version: z.string().regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u).optional(),
  dependencies: z.array(text.refine(value => !/^-/u.test(value) && !/[\r\n\0]/u.test(value))).optional(),
});
export type BackendDefinition = z.infer<typeof backendDefinition>;
type Wizard = { ask: Ask | ScaffoldPrompter; messages: typeof zhCN.scaffold };
const invalid = "BUSINESS_PLUGIN_BACKEND_SOURCE";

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
async function sourceDirectory(project: string, source: string) {
  if (path.win32.isAbsolute(source) || source.includes(":") || source.split(/[\\/]/u).includes("..")) throw new Error(invalid);
  let folder = project;
  for (const part of source.split(/[\\/]/u)) {
    folder = path.join(folder, part);
    if (!(await lstat(folder).catch(() => undefined))?.isDirectory()) throw new Error(invalid);
  }
  return folder;
}

export async function resolveBackendSource(project: string, prior: BackendDefinition, wizard?: Wizard) {
  const prompter = wizard ? resolvePrompter(wizard.ask) : undefined;
  let source = prior.source;
  if (!source || wizard) {
    const choices = await candidates(project);
    if (source && !choices.includes(source)) {
      if (wizard && prompter?.isInteractive) prompter.warn(`${wizard.messages.pluginReselect}（${source}）`);
      else if (wizard) process.stdout.write(wizard.messages.pluginReselect + "    " + source + "\n");
      source = undefined;
    }
    if (wizard && prompter) {
      const initial = source ? String(choices.indexOf(source) + 1) : !prior.source && choices.length === 1 ? "1" : undefined;
      if (prompter.isInteractive && choices.length) {
        const picked = await prompter.select<string>({
          message: wizard.messages.pluginBackendSourceSelect,
          options: [
            ...choices.map(name => ({ value: name, label: name })),
            { value: "__custom__", label: wizard.messages.pluginBackendSourceCustom },
          ],
          initialValue: source ?? (!prior.source && choices.length === 1 ? choices[0] : undefined),
          fallbackPrompt: wizard.messages.pluginBackendSource,
          fallbackDefault: initial,
          parseFallback: answer => answer,
        });
        source = picked === "__custom__"
          ? await prompter.text({
            message: wizard.messages.pluginBackendSourceCustom,
            placeholder: "agents/my_agent",
            validate: value => (value.trim() ? undefined : wizard.messages.pluginBackendSourceRequired),
          })
          : picked;
      } else if (prompter.isInteractive) {
        source = await prompter.text({
          message: wizard.messages.pluginBackendSourceCustom,
          placeholder: "agents/my_agent",
          validate: value => (value.trim() ? undefined : wizard.messages.pluginBackendSourceRequired),
        });
      } else {
        choices.forEach((name, i) => process.stdout.write(String(i + 1) + ". " + name + "\n"));
        const answer = await prompter.ask(wizard.messages.pluginBackendSource, initial);
        source = /^\d+$/u.test(answer) ? choices[Number(answer) - 1] : answer;
      }
    } else if (choices.length === 1) source = choices[0];
    if (!source) throw new Error(invalid, { cause: choices.join(", ") });
  }
  const folder = await sourceDirectory(project, source);
  const plugin = (await lstat(path.join(folder, "plugin.yaml")).catch(() => undefined))?.isFile();
  const basename = path.basename(folder);
  const selected = { ...prior, source: path.relative(project, folder).split(path.sep).join("/") || "." };
  if (wizard && prompter) {
    const { messages } = wizard;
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
      selected.name = await prompter.text({
        message: messages.pluginBackendName,
        defaultValue: defaultName,
      }) || undefined;
      selected.version = await prompter.text({
        message: messages.pluginBackendVersion,
        defaultValue: defaultVersion,
      }) || undefined;
      selected.dependencies = [];
      for (;;) {
        const value = await prompter.text({
          message: messages.pluginBackendDependency,
          defaultValue: defaultDeps[selected.dependencies.length],
        });
        if (!value || value === "-") break;
        selected.dependencies.push(value);
      }
    }
  }
  const result = backendDefinition.safeParse(selected);
  if (!result.success || (!plugin && !selected.name && !backendName.safeParse(basename).success)) throw new Error(invalid);
  return { folder, options: result.data };
}
