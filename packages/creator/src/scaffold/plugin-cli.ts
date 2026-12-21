import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { exportBusinessPlugin, planBusinessPluginInstall } from "@za38.03/agent-ui-creator/project/dev";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { packBusinessPlugin, readBusinessPluginArchive } from "./plugin-archive.js";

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

/** Pack or install one local frontend plugin in the current Agent UI project. */
export async function runPluginCLI(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    id: { type: "string" }, out: { type: "string" }, locale: { type: "string" },
    help: { type: "boolean", short: "h" },
  } });
  const locale = values.locale === "en-US" ? enUS : zhCN;
  const messages = locale.scaffold;
  if (values.locale !== undefined && values.locale !== "en-US" && values.locale !== "zh-CN") {
    throw new Error(messages.invalidLocale);
  }
  if (values.help || !args.length) {
    process.stdout.write(messages.pluginHelp + "\n");
    return;
  }
  try {
    await runPluginAction(positionals, values, messages);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = pluginErrorCode(error);
    const errors: Record<string, string> = locale.pluginErrors;
    if (!Object.hasOwn(errors, code)) throw error;
    const context = error.cause instanceof AggregateError ? ` (${error.cause.message})` : "";
    throw new Error(`${errors[code]}${context} [${code}]`, { cause: error });
  }
}

async function runPluginAction(
  positionals: string[], values: { id?: string; out?: string }, messages: typeof zhCN.scaffold,
) {
  const [action, input] = positionals;
  if (!input || positionals.length !== 2) throw new Error(messages.pluginHelp);
  const root = process.cwd();
  if (action === "pack" && values.id) {
    if (values.out === "") throw new Error(messages.pluginHelp);
    const plugin = await exportBusinessPlugin(root, input);
    // A manifest version is free text. Keep the default filename portable and inside cwd.
    if (values.out === undefined && /[<>:"/\\|?*]/u.test(plugin.version)) {
      throw new Error(messages.pluginInvalidFilenameVersion);
    }
    const output = path.resolve(root, values.out ?? `${values.id}-${plugin.version}.zip`);
    await writeFile(output, packBusinessPlugin(values.id, plugin), { flag: "wx" });
    process.stdout.write(`${messages.pluginPacked} ${plugin.name} ${plugin.version}\n${output}\n`);
    return;
  }
  if (action !== "install" || values.id !== undefined || values.out !== undefined) throw new Error(messages.pluginHelp);

  const { metadata, source } = readBusinessPluginArchive(await readFile(path.resolve(root, input)));
  const plan = await planBusinessPluginInstall(root, source);
  const after = plan.afterPluginId ? ` (${messages.pluginAfter} ${plan.afterPluginId})` : "";
  process.stdout.write([
    `${metadata.name} ${metadata.version}    ${metadata.id}`,
    `${messages.pluginProject}    ${root}`,
    `${messages.pluginTarget}    ${plan.target}/`,
    `${messages.pluginPlacement}    ${source.placement.parentPluginId} → ${source.placement.slot}${after}`,
  ].join("\n") + "\n");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  try {
    const answer = await prompt.question(messages.pluginConfirm, { signal: abort.signal });
    if (!/^(y|yes)$/iu.test(answer.trim())) {
      process.stdout.write(messages.pluginCancelled + "\n");
      return;
    }
  } finally {
    process.off("SIGINT", stop);
    prompt.close();
  }
  await plan.apply();
  process.stdout.write(`${messages.pluginInstalled} ${source.pluginId}\n`);
}
