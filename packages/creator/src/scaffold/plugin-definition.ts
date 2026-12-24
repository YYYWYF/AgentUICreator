import { lstatSync, statSync } from "node:fs";
import { lstat, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { listBusinessPlugins, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { backendDefinition, resolveBackendSource } from "./backend-plugin-source.js";
import { releaseSnapshotSchema } from "./plugin-release.js";
import { publishFile } from "./plugin-publication.js";
import { versionFilenameIssue } from "./path-input.js";
import { PluginInputError, readPluginZip } from "./plugin-input.js";
import { placementSchema, validateBusinessId, validBackendZipName } from "./plugin-archive.js";
import { resolvePrompter, type Ask, type ScaffoldPrompter } from "./prompts.js";

export type { Ask };
type Messages = typeof zhCN.scaffold;
const businessIdPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

const text = z.string().trim().min(1);
const definition = z.strictObject({
  id: text, name: text, version: text, publisher: z.object({ id: text, name: text }),
  lastExport: releaseSnapshotSchema.optional(),
  frontend: z.strictObject({
    project: z.enum([".", "./frontend"]),
    observed: z.record(text, z.strictObject({ name: text, placed: z.boolean() })).optional(),
    plugins: z.array(z.strictObject({ id: text, required: z.boolean(), placement: placementSchema.optional() })).min(1),
    placement: placementSchema.optional(),
  }).optional(),
  backend: z.union([backendDefinition, z.strictObject({ archive: text })]).optional(),
});
export type Definition = z.infer<typeof definition>;
type Candidate = Awaited<ReturnType<typeof listBusinessPlugins>>[number];

function reviewCandidates(
  prior: Definition["frontend"], project: string, plugins: Candidate[], messages: Messages, prompter: ScaffoldPrompter,
) {
  const indices = new Set<number>();
  const positions = new Map<string, number>();
  const saved = new Set(prior?.plugins.map(item => item.id));
  const states: Record<string, string> = { enabled: messages.pluginEnabled, disabled: messages.pluginDisabled, unplaced: messages.pluginUnplaced };
  const printList = !prompter.isInteractive;
  plugins.forEach((item, i) => {
    positions.set(item.pluginId, positions.has(item.pluginId) ? 0 : i + 1);
    if (printList) {
      const label = prior && !saved.has(item.pluginId) ? "    " + messages.pluginNotSelected : "";
      process.stdout.write(String(i + 1) + ". " + [item.pluginId, item.name, states[item.status]].join("    ") + label + "\n");
    }
  });
  if (!prior) return { positions, saved, states };
  const warnings: string[] = [];
  if (prior.project !== project) {
    if (prompter.isInteractive) warnings.push(`${messages.pluginProject}：${prior.project} → ${project}`);
    else process.stdout.write(messages.pluginProject + "    " + prior.project + " → " + project + "\n");
  }
  for (const { id } of prior.plugins) {
    const index = positions.get(id);
    const item = index ? plugins[index - 1] : undefined;
    const before = prior.observed?.[id];
    let reason: string | undefined;
    if (index === 0 || (index && indices.has(index))) reason = messages.pluginAmbiguousSelection;
    else if (!index || !item) reason = messages.pluginMissingSelection;
    else if (before && before.name !== item.name) reason = before.name + " → " + item.name;
    else if (before?.placed && item.status === "unplaced") reason = messages.pluginUnplaced;
    else indices.add(index);
    if (reason) {
      if (prompter.isInteractive) warnings.push(`${id}：${reason}`);
      else process.stdout.write(id + "    " + reason + "\n");
    }
  }
  const valid = prior.project === project && indices.size === prior.plugins.length;
  if (!valid) {
    if (prompter.isInteractive) warnings.push(messages.pluginReselect);
    else process.stdout.write(messages.pluginReselect + "\n");
  }
  if (warnings.length) prompter.warn(warnings.join("\n"));
  return { positions, saved, states, initial: valid ? [...indices].join(",") : undefined };
}

async function definitionFolder(root: string, create = false) {
  let dir = root;
  for (const name of [".za38", "packaging"]) {
    dir = path.join(dir, name);
    if (create) await mkdir(dir, { recursive: true });
    const stat = await lstat(dir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    });
    if (stat && !stat.isDirectory()) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  }
  return dir;
}

async function chooseDefinition(root: string, prompter: ScaffoldPrompter, messages: Messages) {
  const dir = await definitionFolder(root);
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  });
  const names = entries.filter(item => item.isFile() && item.name.endsWith(".json")).map(item => item.name).sort();
  if (!names.length) return;
  const selectedName = await prompter.select<string>({
    message: messages.pluginDefinitionSelect,
    options: [
      ...names.map(name => ({ value: name, label: name.replace(/\.json$/u, ""), hint: name })),
      { value: "__new__", label: messages.pluginDefinitionNew },
    ],
    initialValue: names[0],
    fallbackPrompt: messages.pluginDefinition,
    fallbackDefault: "0",
    printFallback() {
      process.stdout.write(messages.pluginDefinitionHeader + "\n");
      names.forEach((name, i) => process.stdout.write(`${i + 1}. ${name}\n`));
    },
    parseFallback(answer) {
      const index = Number(answer);
      if (index === 0) return "__new__";
      const name = names[index - 1];
      if (!name) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      return name;
    },
  });
  if (selectedName === "__new__") return;
  const file = path.join(dir, selectedName);
  const original = await readFile(file, "utf8");
  try {
    return { file, original, value: definition.parse(JSON.parse(original)) };
  } catch { throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID"); }
}

async function askBackendPath(
  root: string, mode: "1" | "2", initial: string | undefined, prompter: ScaffoldPrompter, messages: Messages,
) {
  const archive = mode === "1";
  const validate = (value: string) => {
    if (!value.trim()) return messages.pluginBackendPathRequired;
    const target = path.resolve(root, value);
    if (path.isAbsolute(path.relative(root, target))) return messages.pluginBackendPathInvalid;
    try {
      if (archive) {
        if (!statSync(target).isFile()) return messages.pluginBackendPathNotFile;
        if (!validBackendZipName(path.basename(target))) return messages.pluginBackendZipName;
      } else {
        const info = lstatSync(target);
        if (info.isSymbolicLink()) return messages.pluginSourceLink;
        if (!info.isDirectory()) return messages.pluginBackendPathNotDir;
      }
    } catch {
      return messages.pluginBackendPathMissing;
    }
    return undefined;
  };
  for (;;) {
    const input = await prompter.text({
      message: prompter.isInteractive
        ? (archive ? messages.pluginBackendArchivePath : messages.pluginBackendProjectPath)
        : messages.pluginBackendPath,
      defaultValue: initial,
      placeholder: initial ?? (archive ? "./backend-plugin.zip" : "./backend"),
      validate,
    });
    const target = path.resolve(root, input);
    try {
      const issue = validate(input);
      if (issue) throw new PluginInputError(archive ? "BUSINESS_PLUGIN_INVALID_BACKEND" : "BUSINESS_PLUGIN_TARGET_REQUIRED", issue);
      // Clack validation is synchronous. Read the ZIP asynchronously and retry just this field.
      const bytes = archive ? await readPluginZip(target, "backend", messages, { flag: false }) : undefined;
      return { relative: path.relative(root, target).split(path.sep).join("/") || ".", bytes };
    } catch (error) {
      if (!prompter.isInteractive || !(error instanceof PluginInputError)) throw error;
      prompter.warn(error.hint);
      initial = undefined;
    }
  }
}

/** Re-scan the selected project. A saved definition supplies defaults, never execution authority. */
export async function choosePackage(
  root: string, frontend: () => Promise<string>, askOrPrompter: Ask | ScaffoldPrompter, messages: Messages, defaultBackendDirectory?: string,
  outputPath?: string,
) {
  const prompter = resolvePrompter(askOrPrompter);
  const resolvedRoot = path.resolve(root);
  const previous = await chooseDefinition(root, prompter, messages);
  const old = previous?.value;
  if (old) {
    if (prompter.isInteractive) prompter.info(`${messages.pluginPrevious}：${old.id}（${old.name} v${old.version}）`);
    else process.stdout.write([messages.pluginPrevious, old.id, old.name, old.version].join("    ") + "\n");
  }
  const defaultScope: "1" | "2" | "3" = old?.backend ? (old.frontend ? "3" : "2") : "1";
  const scope = await prompter.select<"1" | "2" | "3">({
    message: messages.pluginScopeSelect,
    options: [
      { value: "1", label: messages.contentFrontendOnly, hint: messages.pluginScopeFrontendHint },
      { value: "2", label: messages.contentBackendOnly, hint: messages.pluginScopeBackendHint },
      { value: "3", label: messages.contentBoth, hint: messages.pluginScopeBothHint },
    ],
    initialValue: defaultScope,
    fallbackPrompt: messages.pluginScope,
    fallbackDefault: defaultScope,
    parseFallback(answer) {
      if (answer === "1" || answer === "2" || answer === "3") return answer;
      throw new Error(messages.invalidContent);
    },
  });
  let selected: (Candidate & { required: boolean })[] | undefined;
  let project: "." | "./frontend" = ".";
  if (scope !== "2") {
    const target = await frontend();
    project = path.resolve(target) === resolvedRoot ? "." : "./frontend";
    // The platform preset installs this navigation demo as project-owned source.
    const plugins = (await listBusinessPlugins(target)).filter(item => item.pluginId !== "project-workspace");
    const { initial, positions, saved, states } = reviewCandidates(old?.frontend, project, plugins, messages, prompter);
    if (!plugins.length) throw new Error("BUSINESS_PLUGIN_NO_CANDIDATES");
    const prior = old?.frontend?.project === project ? old.frontend : undefined;
    const chosenIndices = await prompter.multiselect<string>({
      message: messages.pluginChooseSelect,
      options: plugins.map((item, i) => ({
        value: String(i + 1),
        label: item.name && item.name !== item.pluginId ? `${item.pluginId} (${item.name})` : item.pluginId,
        hint: [
          states[item.status],
          old?.frontend && !saved.has(item.pluginId) ? messages.pluginNotSelected : "",
          positions.get(item.pluginId) === 0 ? messages.pluginAmbiguousSelection : "",
        ].filter(Boolean).join(" · "),
        disabled: positions.get(item.pluginId) === 0,
      })),
      initialValues: initial ? initial.split(",") : undefined,
      required: true,
      fallbackPrompt: messages.pluginChoose,
      fallbackDefault: initial,
      parseFallback(answer) {
        return answer.split(",").map(token => token.trim());
      },
    });
    const choices = chosenIndices.map(index => {
      const item = plugins[Number(index) - 1];
      if (!item || !positions.get(item.pluginId)) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
      return item;
    });
    if (!choices.length || new Set(choices).size !== choices.length) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const previousOptional = choices.flatMap((choice, i) =>
      prior?.plugins.some(item => item.id === choice.pluginId && !item.required) ? [i + 1] : []);
    let optional: number[] = [];
    if (choices.length > 1) {
      for (;;) {
        const picked = await prompter.multiselect<string>({
          message: messages.pluginOptionalSelect,
          options: choices.map((choice, i) => ({
            value: String(i + 1),
            label: choice.pluginId,
            ...(choice.name && choice.name !== choice.pluginId && { hint: choice.name }),
          })),
          initialValues: previousOptional.map(String),
          required: false,
          fallbackPrompt: messages.pluginOptional,
          fallbackDefault: previousOptional.join(",") || "0",
          printFallback() {
            choices.forEach((choice, i) => process.stdout.write(`${i + 1}. ${choice.pluginId}\n`));
          },
          parseFallback(input) {
            return input === "0" ? [] : input.split(",").map(token => token.trim());
          },
        });
        optional = picked.map(token => Number(token));
        if (optional.some(index => !choices[index - 1])) {
          throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
        }
        if (new Set(optional).size === choices.length) {
          if (prompter.isInteractive) {
            prompter.warn(messages.pluginOptionalAllError);
            continue;
          }
          throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
        }
        break;
      }
    }
    selected = choices.map((item, i) => ({ ...item, required: !optional.includes(i + 1) }));
  }
  let backend: Definition["backend"];
  let archiveBytes: Buffer | undefined;
  if (scope !== "1") {
    const prior = old?.backend;
    const autoBackendDirectory = prompter.isInteractive && defaultBackendDirectory
      && (!prior || ("project" in prior && path.resolve(root, prior.project) === path.resolve(root, defaultBackendDirectory)))
      && (await lstat(path.resolve(root, defaultBackendDirectory)).catch(() => undefined))?.isDirectory()
      ? defaultBackendDirectory
      : undefined;
    if (autoBackendDirectory) {
      const relative = path.relative(resolvedRoot, path.resolve(resolvedRoot, autoBackendDirectory)).split(path.sep).join("/") || ".";
      if (path.isAbsolute(relative)) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      const displayDir = relative === "." ? "." : `./${relative}`;
      prompter.info(format(messages.pluginBackendProjectAuto, displayDir));
      const existing = prior && "project" in prior ? { ...prior, project: relative } : { project: relative };
      backend = (await resolveBackendSource(path.resolve(root, relative), existing, { ask: prompter, messages })).options;
    } else {
      const interactiveDefaultMode: "1" | "2" = prior && "archive" in prior ? "1" : "2";
      const fallbackDefaultMode: "1" | "2" = prior && "project" in prior ? "2" : "1";
      const mode = await prompter.select<"1" | "2">({
        message: messages.pluginBackendModeSelect,
        options: [
          { value: "2", label: messages.pluginBackendModeProject, hint: messages.pluginBackendModeProjectHint },
          { value: "1", label: messages.pluginBackendModeArchive, hint: messages.pluginBackendModeArchiveHint },
        ],
        initialValue: interactiveDefaultMode,
        fallbackPrompt: messages.pluginBackendMode,
        fallbackDefault: fallbackDefaultMode,
        parseFallback(answer) {
          if (answer === "1" || answer === "2") return answer;
          throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
        },
      });
      const last = (prior && (mode === "1" && "archive" in prior ? prior.archive : mode === "2" && "project" in prior ? prior.project : undefined))
        ?? (mode === "2" ? defaultBackendDirectory : undefined);
      let initial = last;
      if (prior && last) {
        const info = await lstat(path.resolve(root, last)).catch(() => undefined);
        if (!(mode === "1" ? info?.isFile() : info?.isDirectory())) {
          if (prompter.isInteractive) prompter.warn(`${messages.pluginReselect}（${last}）`);
          else process.stdout.write(messages.pluginReselect + "    " + last + "\n");
          initial = undefined;
        }
      }
      const { relative, bytes } = await askBackendPath(resolvedRoot, mode, initial, prompter, messages);
      if (mode === "1") {
        backend = { archive: relative };
        archiveBytes = bytes;
      } else {
        const existing = prior && "project" in prior && path.resolve(root, prior.project) === path.resolve(root, relative)
          ? { ...prior, project: relative } : { project: relative };
        backend = (await resolveBackendSource(path.resolve(root, relative), existing, { ask: prompter, messages })).options;
      }
    }
  }
  const idPlaceholder = old?.id ?? `za38.${selected?.[0]?.pluginId ?? "demo"}`;
  const id = await prompter.text({
    message: messages.pluginBusinessId,
    defaultValue: old?.id,
    placeholder: idPlaceholder,
    validate: value => (businessIdPattern.test(value) ? undefined : messages.pluginBusinessIdInvalid),
  });
  validateBusinessId(id);
  const publisher = id.split(".")[0]!;
  const fallbackDefaultName = old?.name ?? selected?.[0]?.name;
  const defaultName = fallbackDefaultName ?? id.split(".")[1]!;
  const defaultVersion = old?.version ?? selected?.[0]?.version ?? "1.0.0";
  const defaultPublisherName = old?.publisher.name ?? publisher;
  let name = defaultName;
  let version = defaultVersion;
  let publisherName = defaultPublisherName;
  const validateVersion = (value: string) => outputPath === undefined
    ? versionFilenameIssue(value, messages)
    : value.trim() ? undefined : messages.pluginVersionRequired;
  const invalidDefault = validateVersion(defaultVersion);
  let customizeMeta = !prompter.isInteractive;
  if (prompter.isInteractive) {
    const metaChoice = await prompter.select<"skip" | "edit">({
      message: messages.pluginMetadataSelect,
      options: [
        {
          value: "skip",
          label: messages.pluginMetadataSkip,
          hint: format(messages.pluginMetadataSummary, defaultName, defaultVersion, defaultPublisherName),
        },
        {
          value: "edit",
          label: messages.pluginMetadataEdit,
          hint: messages.pluginMetadataEditHint,
        },
      ],
      initialValue: "skip",
      fallbackPrompt: messages.pluginMetadataSelect,
      fallbackDefault: "skip",
      parseFallback: answer => (answer === "edit" ? "edit" : "skip"),
    });
    customizeMeta = metaChoice === "edit";
    if (!customizeMeta && !invalidDefault) {
      prompter.info(format(messages.pluginMetadataSkippedHint, defaultName, defaultVersion, defaultPublisherName, id));
    }
  }
  if (customizeMeta) {
    name = await prompter.text({
      message: messages.pluginName, defaultValue: prompter.isInteractive ? defaultName : fallbackDefaultName,
      validate: value => value.trim() ? undefined : messages.pluginNameRequired,
    });
    if (!name.trim()) throw new PluginInputError("BUSINESS_PLUGIN_DEFINITION_INVALID", messages.pluginNameRequired);
  }
  if (customizeMeta || invalidDefault) {
    if (invalidDefault && prompter.isInteractive) prompter.warn(invalidDefault);
    version = await prompter.text({
      message: messages.pluginVersion, defaultValue: invalidDefault ? undefined : defaultVersion, validate: validateVersion,
    });
    const issue = validateVersion(version);
    if (issue) throw new PluginInputError("BUSINESS_PLUGIN_DEFINITION_INVALID", issue);
  }
  if (customizeMeta) {
    publisherName = await prompter.text({ message: messages.pluginPublisher, defaultValue: defaultPublisherName });
  }
  const parsed = definition.safeParse({
    id,
    name,
    version,
    publisher: { id: publisher, name: publisherName },
    ...(selected && { frontend: {
      project, plugins: selected.map(({ pluginId, required }) => ({ id: pluginId, required })),
      observed: Object.fromEntries(selected.map(item => [item.pluginId, { name: item.name, placed: item.status !== "unplaced" }])),
    } }),
    ...(backend && { backend }),
  });
  if (!parsed.success) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  const value = parsed.data;
  return {
    value, previous: old, archiveBytes,
    priorPlacement(id: string) {
      const prior = old?.frontend?.project === project ? old.frontend : undefined;
      const item = prior?.plugins.find(plugin => plugin.id === id);
      return item?.placement ?? (prior?.plugins.length === 1 && item ? prior.placement : undefined);
    },
    async save(placements: Map<string, BusinessPlacement>, signal?: AbortSignal) {
      if (value.frontend) {
        for (const plugin of value.frontend.plugins) {
          const placement = placements.get(plugin.id);
          if (value.frontend.plugins.length === 1) value.frontend.placement = placement;
          else plugin.placement = placement;
        }
      }
      // A direct Python URL can contain credentials. Keep it out of shared defaults.
      if (value.backend && "project" in value.backend && value.backend.dependencies?.some(dep => dep.includes("@"))) {
        value.backend.dependencies = value.backend.dependencies.filter(dep => !dep.includes("@"));
        if (prompter.isInteractive) prompter.warn(messages.pluginReleaseDirectReference);
        else process.stdout.write(messages.pluginReleaseDirectReference + "\n");
      }
      const dir = await definitionFolder(root, true);
      const update = previous && previous.value.id === id ? previous : undefined;
      const file = update?.file ?? path.join(dir, id + ".json");
      const cleanup = await publishFile(file, Buffer.from(JSON.stringify(value, null, 2) + "\n"),
        bytes => definition.parse(JSON.parse(bytes.toString())), signal, update && { root, source: update.original });
      if (cleanup) process.stderr.write(messages.pluginTempCleanup + " " + cleanup + "\n");
      if (prompter.isInteractive) prompter.info(`${messages.pluginSaved}：${file}`);
      else process.stdout.write(messages.pluginSaved + " " + file + "\n");
    },
  };
}
