import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { listBusinessPlugins, type BusinessPlacement } from "@za38.03/agent-ui-creator/project/dev";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { placementSchema, validateBusinessId } from "./plugin-archive.js";

export type Ask = (prompt: string, initial?: string) => Promise<string>;
type Messages = typeof zhCN.scaffold;
const text = z.string().trim().min(1);
const definition = z.strictObject({
  id: text, name: text, version: text, publisher: z.object({ id: text, name: text }),
  frontend: z.strictObject({
    project: z.enum([".", "./frontend"]),
    plugins: z.tuple([z.strictObject({ id: text, required: z.literal(true) })]),
    placement: placementSchema.optional(),
  }).optional(),
  backend: z.union([z.strictObject({ project: text }), z.strictObject({ archive: text })]).optional(),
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
  root: string, frontend: () => Promise<string>, ask: Ask, messages: Messages,
) {
  const previous = await chooseDefinition(root, ask, messages);
  const old = previous?.value;
  const scope = await ask(messages.pluginScope, old?.backend ? old.frontend ? "3" : "2" : "1");
  if (!["1", "2", "3"].includes(scope)) throw new Error(messages.invalidContent);
  let selected;
  let project: "." | "./frontend" = ".";
  if (scope !== "2") {
    const target = await frontend();
    project = target === root ? "." : "./frontend";
    const plugins = await listBusinessPlugins(target);
    if (!plugins.length) throw new Error("BUSINESS_PLUGIN_NO_CANDIDATES");
    const states: Record<string, string> = { enabled: messages.pluginEnabled, disabled: messages.pluginDisabled, unplaced: messages.pluginUnplaced };
    plugins.forEach((item, i) => process.stdout.write(`${i + 1}. ${item.pluginId}    ${item.name}    ${states[item.status]}\n`));
    const prior = old?.frontend;
    const index = plugins.findIndex(item => item.pluginId === prior?.plugins[0].id);
    if (prior && (index < 0 || prior.project !== project)) process.stdout.write(messages.pluginReselect + "\n");
    const answer = await ask(messages.pluginChoose, index >= 0 && prior?.project === project ? String(index + 1) : undefined);
    selected = plugins[Number(answer) - 1];
    if (!selected) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
  }
  let backend: Definition["backend"];
  if (scope !== "1") {
    const prior = old?.backend;
    const mode = await ask(messages.pluginBackendMode, prior && "project" in prior ? "2" : "1");
    if (mode !== "1" && mode !== "2") throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const last = prior && (mode === "1" && "archive" in prior ? prior.archive : mode === "2" && "project" in prior ? prior.project : undefined);
    const input = await ask(messages.pluginBackendPath, last);
    if (!input) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    const relative = path.relative(root, path.resolve(root, input)).split(path.sep).join("/") || ".";
    if (path.isAbsolute(relative)) throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
    backend = mode === "1" ? { archive: relative } : { project: relative };
    process.stdout.write(messages.pluginWholeBackend + "\n");
  }
  const id = await ask(messages.pluginBusinessId, old?.id);
  validateBusinessId(id);
  const publisher = id.split(".")[0]!;
  const value = definition.parse({
    id, name: await ask(messages.pluginName, old?.name ?? selected?.name),
    version: await ask(messages.pluginVersion, old?.version ?? selected?.version ?? "1.0.0"),
    publisher: { id: publisher, name: await ask(messages.pluginPublisher, old?.publisher.name ?? publisher) },
    ...(selected && { frontend: { project, plugins: [{ id: selected.pluginId, required: true }] } }),
    ...(backend && { backend }),
  });
  return {
    value, pluginId: selected?.pluginId,
    priorPlacement: old?.frontend?.plugins[0].id === selected?.pluginId ? old?.frontend?.placement : undefined,
    async save(placement?: BusinessPlacement) {
      if (value.frontend && placement) value.frontend.placement = placement;
      const dir = await definitionFolder(root, true);
      const update = previous && previous.value.id === id ? previous : undefined;
      const file = update?.file ?? path.join(dir, id + ".json");
      if (update && (!(await lstat(file)).isFile() || await readFile(file, "utf8") !== update.original)) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
      await writeFile(file, JSON.stringify(value, null, 2) + "\n", { flag: update ? "w" : "wx" });
      process.stdout.write(messages.pluginSaved + " " + file + "\n");
    },
  };
}
