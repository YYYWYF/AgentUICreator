import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { listBusinessPlugins, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { backendDefinition, resolveBackendSource } from "./backend-plugin-source.js";
import { placementSchema, validateBusinessId } from "./plugin-archive.js";

export type Ask = (prompt: string, initial?: string) => Promise<string>;
type Messages = typeof zhCN.scaffold;
const text = z.string().trim().min(1);
const definition = z.strictObject({
  id: text, name: text, version: text, publisher: z.object({ id: text, name: text }),
  frontend: z.strictObject({
    project: z.enum([".", "./frontend"]),
    plugins: z.array(z.strictObject({ id: text, required: z.boolean(), placement: placementSchema.optional() })).min(1),
    placement: placementSchema.optional(),
  }).optional(),
  backend: z.union([backendDefinition, z.strictObject({ archive: text })]).optional(),
});
type Definition = z.infer<typeof definition>;

async function definitionFolder(root: string, create = false) {
  let dir = root;
  for (const name of [".za38", "packaging"]) {
    dir = path.join(dir, name);
    if (create) await mkdir(dir, { recursive: true });
    const stat = await lstat(dir).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (stat && !stat.isDirectory()) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  }
  return dir;
}

async function chooseDefinition(root: string, ask: Ask, messages: Messages) {
  const dir = await definitionFolder(root);
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code !== "ENOENT") throw error;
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
  const scope = await ask(messages.pluginScope, old?.backend ? old.frontend ? "3" : "2" : "1");
  if (!["1", "2", "3"].includes(scope)) throw new Error(messages.invalidContent);
  let selected: (Awaited<ReturnType<typeof listBusinessPlugins>>[number] & { required: boolean })[] | undefined;
  let project: "." | "./frontend" = ".";
  if (scope !== "2") {
    const target = await frontend();
    project = path.resolve(target) === resolvedRoot ? "." : "./frontend";
    const plugins = await listBusinessPlugins(target);
    if (!plugins.length) throw new Error("BUSINESS_PLUGIN_NO_CANDIDATES");
    const states: Record<string, string> = { enabled: messages.pluginEnabled, disabled: messages.pluginDisabled, unplaced: messages.pluginUnplaced };
    plugins.forEach((item, i) => process.stdout.write(`${i + 1}. ${item.pluginId}    ${item.name}    ${states[item.status]}\n`));
    const prior = old?.frontend;
    const indices = prior?.plugins.map(item => plugins.findIndex(plugin => plugin.pluginId === item.id) + 1);
    const valid = prior?.project === project && indices?.every(Boolean);
    if (prior && !valid) process.stdout.write(messages.pluginReselect + "\n");
    const answer = await ask(messages.pluginChoose, valid ? indices?.join(",") : undefined);
    const choices = answer.split(",").map(index => plugins[Number(index) - 1]);
    if (choices.includes(undefined) || new Set(choices).size !== choices.length) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const previousOptional = choices.flatMap((choice, i) =>
      prior?.plugins.some(item => item.id === choice!.pluginId && !item.required) ? [i + 1] : []);
    let optional: number[] = [];
    if (choices.length > 1) {
      choices.forEach((choice, i) => process.stdout.write(`${i + 1}. ${choice!.pluginId}\n`));
      const input = await ask(messages.pluginOptional, previousOptional.join(",") || "0");
      optional = input === "0" ? [] : input.split(",").map(token => Number(token.trim()));
      if (optional.some(index => !choices[index - 1]) || new Set(optional).size === choices.length) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
    }
    selected = choices.map((item, i) => ({ ...item!, required: !optional.includes(i + 1) }));
  }
  let backend: Definition["backend"];
  if (scope !== "1") {
    const prior = old?.backend;
    const mode = await ask(messages.pluginBackendMode, prior && "project" in prior ? "2" : "1");
    if (mode !== "1" && mode !== "2") throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const last = (prior && (mode === "1" && "archive" in prior ? prior.archive : mode === "2" && "project" in prior ? prior.project : undefined))
      ?? (mode === "2" ? defaultBackendDirectory : undefined);
    const input = await ask(messages.pluginBackendPath, last);
    if (!input) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const relative = path.relative(resolvedRoot, path.resolve(resolvedRoot, input)).split(path.sep).join("/") || ".";
    if (path.isAbsolute(relative)) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    if (mode === "1") backend = { archive: relative };
    else {
      const existing = prior && "project" in prior && prior.project === relative ? prior : { project: relative };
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
    ...(selected && { frontend: { project, plugins: selected.map(({ pluginId, required }) => ({ id: pluginId, required })) } }),
    ...(backend && { backend }),
  });
  if (!parsed.success) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  const value = parsed.data;
  return {
    value,
    priorPlacement(id: string) {
      const prior = old?.frontend;
      const item = prior?.plugins.find(plugin => plugin.id === id);
      return item?.placement ?? (prior?.plugins.length === 1 && item ? prior.placement : undefined);
    },
    async save(placements: Map<string, BusinessPlacement>) {
      if (value.frontend) {
        for (const plugin of value.frontend.plugins) {
          const placement = placements.get(plugin.id);
          if (value.frontend.plugins.length === 1) value.frontend.placement = placement;
          else plugin.placement = placement;
        }
      }
      const dir = await definitionFolder(root, true);
      const update = previous && previous.value.id === id ? previous : undefined;
      const file = update?.file ?? path.join(dir, id + ".json");
      if (update) {
        const stat = await lstat(file).catch(() => undefined);
        if (!stat?.isFile() || await readFile(file, "utf8") !== update.original) {
          throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
        }
      }
      await writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: update ? "w" : "wx" });
      process.stdout.write(messages.pluginSaved + " " + file + "\n");
    },
  };
}
