import { createInterface } from "node:readline/promises";
import {
  businessTemplates, planBusinessPluginCreation, type BusinessPlacement, type exportBusinessPlugin,
} from "@za38.03/agent-ui-creator/project/dev";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import type { Ask } from "./plugin-definition.js";

type Messages = typeof zhCN.scaffold;

/** Keep a single iterator for terminal input and scripted, piped answers alike. */
export function authoringPrompt(signal: AbortSignal, messages: Messages) {
  let reader: ReturnType<typeof createInterface> | undefined;
  let lines: AsyncIterator<string> | undefined;
  const ask: Ask = async (question, initial) => {
    signal.throwIfAborted();
    if (!reader) {
      reader = createInterface({ input: process.stdin, output: process.stdout, signal });
      lines = reader[Symbol.asyncIterator]();
    }
    process.stdout.write(question + (initial ? ` [${initial}]` : "") + " ");
    const answer = await lines!.next();
    if (answer.done) throw new Error(messages.pluginCancelled);
    return answer.value.trim() || initial || "";
  };
  return { ask, close: () => reader?.close() };
}

export async function createPlugin(
  root: string, input: string | undefined, options: { template?: string; npm?: string; export?: string },
  ask: Ask, messages: Messages, signal: AbortSignal,
) {
  const wizard = !input || !options.template;
  const pluginId = input ?? await ask(messages.pluginId);
  const choice = options.template ?? await ask(messages.pluginTemplate, "1");
  const template = businessTemplates.find((key, index) => choice === key || choice === String(index + 1));
  if (!template) throw new Error("BUSINESS_PLUGIN_TEMPLATE_INVALID");
  const npm = options.npm ?? (wizard ? await ask(messages.pluginNpm) : "");
  const member = options.export ?? (npm && wizard ? await ask(messages.pluginMember) : "");
  const plan = await planBusinessPluginCreation(root, { pluginId, template, ...(npm && { npm }), ...(member && { member }) });
  process.stdout.write(`${plan.target}/    ${template}    ${npm || messages.pluginLocal}\n`);
  if (wizard && !/^y(es)?$/iu.test(await ask(messages.pluginCreateConfirm))) {
    process.stdout.write(messages.pluginCancelled + "\n");
    return;
  }
  signal.throwIfAborted();
  await plan.apply();
  process.stdout.write(messages.pluginCreated + " " + pluginId + "\n");
}

export function describePlacement(placement: BusinessPlacement, messages: Messages) {
  switch (placement.type) {
    case "application": return messages.pluginApplication;
    case "none": return messages.pluginNoPlacement;
    case "plugin_slot": return `${messages.pluginPlacement}    ${placement.parentPluginId} → ${placement.slot}`;
    default: return `${placement.type}    ${placement.relation} ${placement.anchorPluginId}`;
  }
}

export async function choosePlacement(
  plugin: Awaited<ReturnType<typeof exportBusinessPlugin>>, messages: Messages, ask: Ask,
  option: string | undefined, wizard: boolean, prior?: BusinessPlacement,
) {
  const instance = plugin.composition.instances[0]!;
  const placement = instance.placement;
  const labels: Record<string, string> = {
    declared: messages.pluginDeclared, layout: messages.pluginLayout, none: messages.pluginNotFound, application: messages.pluginApplication,
  };
  const suggested = placement.type === "none" || placement.type === "application" ? "" : "    " + describePlacement(placement, messages);
  process.stdout.write(labels[plugin.origin]! + suggested + "\n");
  if (placement.type === "application") {
    if (option) throw new Error(messages.pluginHelp);
    return;
  }
  if (plugin.candidates.length > 1) {
    plugin.candidates.forEach((item, i) => process.stdout.write(`${i + 1}. ${describePlacement(item, messages)}\n`));
  }
  if (!option && (wizard || placement.type === "none") && plugin.compatibleSlots.length) {
    process.stdout.write(messages.pluginSlots + " " + plugin.compatibleSlots.join(", ") + "\n");
  }
  const previous = prior?.type === "plugin_slot" ? prior.parentPluginId + "." + prior.slot : undefined;
  const saved = previous && plugin.compatibleSlots.includes(previous) ? previous : prior?.type === "none" ? "none" : undefined;
  if (previous && !saved) process.stdout.write(messages.pluginReselect + "\n");
  const choice = option ?? (wizard || placement.type === "none"
    ? await ask(messages.pluginChoosePlacement, saved ?? (placement.type === "none" ? "none" : "auto")) : "auto");
  if (choice === "auto") return;
  if (choice === "none") return { type: "none" } as const;
  const candidate = plugin.candidates[Number(choice) - 1];
  if (candidate) return candidate;
  const match = /^([a-z0-9][a-z0-9-]*)\.([\w-]+)$/u.exec(choice);
  if (!match || !plugin.compatibleSlots.includes(choice)) throw new Error(messages.pluginChoosePlacement);
  return { type: "plugin_slot" as const, parentPluginId: match[1]!, slot: match[2]! };
}

export function resourceSummary(
  messages: Messages, localization: { supportedLocales: string[]; defaultLocale: string } | undefined,
  dependencies: readonly { name: string }[], missing: readonly string[] = [],
) {
  const lines: string[] = [];
  if (localization) {
    lines.push(`${messages.pluginLocales} ${localization.supportedLocales.join(", ")}    ${messages.pluginFallback} ${localization.defaultLocale}`);
    if (localization.supportedLocales.length === 1) lines.push(messages.pluginSingleLanguage);
    if (missing.length) lines.push(messages.pluginMissingTranslations + " " + missing.join(", "));
  }
  if (dependencies.length) lines.push(messages.pluginExternal + " " + dependencies.map(item => item.name).join(", "));
  return lines;
}
