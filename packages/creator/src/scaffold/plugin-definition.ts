import { lstat, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { listBusinessPlugins, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { backendDefinition, resolveBackendSource } from "./backend-plugin-source.js";
import { releaseSnapshotSchema } from "./plugin-release.js";
import { publishFile } from "./plugin-publication.js";
import { placementSchema, validateBusinessId } from "./plugin-archive.js";

export type Ask = (prompt: string, initial?: string) => Promise<string>;
type Messages = typeof zhCN.scaffold;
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
  prior: Definition["frontend"], project: string, plugins: Candidate[], messages: Messages,
) {
  const indices = new Set<number>();
  const positions = new Map<string, number>();
  const saved = new Set(prior?.plugins.map(item => item.id));
  const states: Record<string, string> = { enabled: messages.pluginEnabled, disabled: messages.pluginDisabled, unplaced: messages.pluginUnplaced };
  plugins.forEach((item, i) => {
    positions.set(item.pluginId, positions.has(item.pluginId) ? 0 : i + 1);
    const label = prior && !saved.has(item.pluginId) ? "    " + messages.pluginNotSelected : "";
    process.stdout.write(String(i + 1) + ". " + [item.pluginId, item.name, states[item.status]].join("    ") + label + "\n");
  });
  if (!prior) return { positions };
  if (prior.project !== project) process.stdout.write(messages.pluginProject + "    " + prior.project + " → " + project + "\n");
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
    if (reason) process.stdout.write(id + "    " + reason + "\n");
  }
  const valid = prior.project === project && indices.size === prior.plugins.length;
  if (!valid) process.stdout.write(messages.pluginReselect + "\n");
  return { positions, initial: valid ? [...indices].join(",") : undefined };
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

async function chooseDefinition(root: string, ask: Ask, messages: Messages) {
  const dir = await definitionFolder(root);
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  });
  const names = entries.filter(item => item.isFile() && item.name.endsWith(".json")).map(item => item.name).sort();
  if (!names.length) return;
  names.forEach((name, i) => process.stdout.write(`${i + 1}. ${name}\n`));
  const index = Number(await ask(messages.pluginDefinition, "0"));
  if (index === 0) return;
  const name = names[index - 1];
  if (!name) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  const file = path.join(dir, name);
  const original = await readFile(file, "utf8");
  try {
    return { file, original, value: definition.parse(JSON.parse(original)) };
  } catch { throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID"); }
}

/** Re-scan the selected project. A saved definition supplies defaults, never execution authority. */
export async function choosePackage(
  root: string, frontend: () => Promise<string>, ask: Ask, messages: Messages, defaultBackendDirectory?: string,
) {
  const resolvedRoot = path.resolve(root);
  const previous = await chooseDefinition(root, ask, messages);
  const old = previous?.value;
  if (old) process.stdout.write([messages.pluginPrevious, old.id, old.name, old.version].join("    ") + "\n");
  const scope = await ask(messages.pluginScope, old?.backend ? old.frontend ? "3" : "2" : "1");
  if (!["1", "2", "3"].includes(scope)) throw new Error(messages.invalidContent);
  let selected: (Candidate & { required: boolean })[] | undefined;
  let project: "." | "./frontend" = ".";
  if (scope !== "2") {
    const target = await frontend();
    project = path.resolve(target) === resolvedRoot ? "." : "./frontend";
    const plugins = await listBusinessPlugins(target);
    const { initial, positions } = reviewCandidates(old?.frontend, project, plugins, messages);
    if (!plugins.length) throw new Error("BUSINESS_PLUGIN_NO_CANDIDATES");
    const prior = old?.frontend?.project === project ? old.frontend : undefined;
    const answer = await ask(messages.pluginChoose, initial);
    const choices = answer.split(",").map(index => {
      const item = plugins[Number(index) - 1];
      if (!item || !positions.get(item.pluginId)) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
      return item;
    });
    if (new Set(choices).size !== choices.length) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const previousOptional = choices.flatMap((choice, i) =>
      prior?.plugins.some(item => item.id === choice.pluginId && !item.required) ? [i + 1] : []);
    let optional: number[] = [];
    if (choices.length > 1) {
      choices.forEach((choice, i) => process.stdout.write(`${i + 1}. ${choice.pluginId}\n`));
      const input = await ask(messages.pluginOptional, previousOptional.join(",") || "0");
      optional = input === "0" ? [] : input.split(",").map(token => Number(token.trim()));
      if (optional.some(index => !choices[index - 1]) || new Set(optional).size === choices.length) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
    }
    selected = choices.map((item, i) => ({ ...item, required: !optional.includes(i + 1) }));
  }
  let backend: Definition["backend"];
  if (scope !== "1") {
    const prior = old?.backend;
    const mode = await ask(messages.pluginBackendMode, prior && "project" in prior ? "2" : "1");
    if (mode !== "1" && mode !== "2") throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const last = (prior && (mode === "1" && "archive" in prior ? prior.archive : mode === "2" && "project" in prior ? prior.project : undefined))
      ?? (mode === "2" ? defaultBackendDirectory : undefined);
    let initial = last;
    if (prior && last) {
      const info = await lstat(path.resolve(root, last)).catch(() => undefined);
      if (!(mode === "1" ? info?.isFile() : info?.isDirectory())) {
        process.stdout.write(messages.pluginReselect + "    " + last + "\n");
        initial = undefined;
      }
    }
    const input = await ask(messages.pluginBackendPath, initial);
    if (!input) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const relative = path.relative(resolvedRoot, path.resolve(resolvedRoot, input)).split(path.sep).join("/") || ".";
    if (path.isAbsolute(relative)) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    if (mode === "1") backend = { archive: relative };
    else {
      const existing = prior && "project" in prior && path.resolve(root, prior.project) === path.resolve(root, relative)
        ? { ...prior, project: relative } : { project: relative };
      backend = (await resolveBackendSource(path.resolve(root, relative), existing, { ask, messages })).options;
    }
  }
  const id = await ask(messages.pluginBusinessId, old?.id);
  validateBusinessId(id);
  const publisher = id.split(".")[0]!;
  const parsed = definition.safeParse({
    id, name: await ask(messages.pluginName, old?.name ?? selected?.[0]?.name),
    version: await ask(messages.pluginVersion, old?.version ?? selected?.[0]?.version ?? "1.0.0"),
    publisher: { id: publisher, name: await ask(messages.pluginPublisher, old?.publisher.name ?? publisher) },
    ...(selected && { frontend: {
      project, plugins: selected.map(({ pluginId, required }) => ({ id: pluginId, required })),
      observed: Object.fromEntries(selected.map(item => [item.pluginId, { name: item.name, placed: item.status !== "unplaced" }])),
    } }),
    ...(backend && { backend }),
  });
  if (!parsed.success) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  const value = parsed.data;
  return {
    value, previous: old,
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
        process.stdout.write(messages.pluginReleaseDirectReference + "\n");
      }
      const dir = await definitionFolder(root, true);
      const update = previous && previous.value.id === id ? previous : undefined;
      const file = update?.file ?? path.join(dir, id + ".json");
      const cleanup = await publishFile(file, Buffer.from(JSON.stringify(value, null, 2) + "\n"),
        bytes => definition.parse(JSON.parse(bytes.toString())), signal, update && { root, source: update.original });
      if (cleanup) process.stderr.write(messages.pluginTempCleanup + " " + cleanup + "\n");
      process.stdout.write(messages.pluginSaved + " " + file + "\n");
    },
  };
}
