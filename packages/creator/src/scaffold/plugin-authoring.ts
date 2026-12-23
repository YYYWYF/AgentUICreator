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
    if (answer.done) throw new Error(messages.pluginOperationCancelled);
    return answer.value.trim() || initial || "";
  };
  return { ask, close: () => reader?.close() };
}

export async function createPlugin(
  root: string, input: string | undefined, options: { template?: string; npm?: string; export?: string; "with-locales"?: boolean },
  ask: Ask, messages: Messages, signal: AbortSignal,
) {
  const wizard = !input || !options.template;
  const pluginId = input ?? await ask(messages.pluginId);
  const choice = options.template ?? await ask(messages.pluginTemplate, "1");
  const template = businessTemplates.find((key, index) => choice === key || choice === String(index + 1));
  if (!template) throw new Error("BUSINESS_PLUGIN_TEMPLATE_INVALID");
  const npm = options.npm ?? (wizard ? await ask(messages.pluginNpm) : "");
  const member = options.export ?? (npm && wizard ? await ask(messages.pluginMember) : "");
  const plan = await planBusinessPluginCreation(root, {
    pluginId, template, ...(npm && { npm }), ...(member && { member }), ...(options["with-locales"] && { withLocales: true }),
  });
  process.stdout.write(`${plan.target}/    ${template}    ${npm || messages.pluginLocal}\n`);
  if (wizard && !/^y(es)?$/iu.test(await ask(messages.pluginCreateConfirm))) {
    process.stdout.write(messages.pluginOperationCancelled + "\n");
    return;
  }
  signal.throwIfAborted();
  await plan.apply();
  process.stdout.write(messages.pluginCreated + " " + pluginId + "\n");
}

function samePlacement(a: BusinessPlacement, b: BusinessPlacement): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "plugin_slot" && b.type === "plugin_slot") return a.parentPluginId === b.parentPluginId && a.slot === b.slot;
  if (a.type === "sibling" && b.type === "sibling") return a.anchorPluginId === b.anchorPluginId && a.relation === b.relation;
  if (a.type === "relative" && b.type === "relative") return a.anchorPluginId === b.anchorPluginId && a.relation === b.relation;
  return true;
}

export function describePlacement(placement: BusinessPlacement, messages: Messages) {
  const relations = {
    before: messages.pluginRelationBefore,
    after: messages.pluginRelationAfter,
    above: messages.pluginRelationAbove,
    below: messages.pluginRelationBelow,
  } as const;
  switch (placement.type) {
    case "application": return messages.pluginApplication;
    case "none": return messages.pluginNoPlacement;
    case "plugin_slot": return `${messages.pluginPlacement}    ${placement.parentPluginId} → ${placement.slot}`;
    case "sibling": return `${messages.pluginPlacementSibling}    ${relations[placement.relation]} ${placement.anchorPluginId}`;
    default: return `${messages.pluginPlacementRelative}    ${relations[placement.relation]} ${placement.anchorPluginId}`;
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
  if (plugin.candidates.length > 1 || (prior?.type === "sibling" && samePlacement(placement, prior))) {
    plugin.candidates.forEach((item, i) => process.stdout.write(`${i + 1}. ${describePlacement(item, messages)}\n`));
  }
  const shouldPrompt = wizard || (placement.type === "none" && Boolean(process.stdin.isTTY));
  if (!option && shouldPrompt && plugin.compatibleSlots.length) {
    process.stdout.write(messages.pluginSlots + " " + plugin.compatibleSlots.join(", ") + "\n");
  }
  let saved: string | undefined;
  let stalePrior = false;
  if (prior) {
    if (prior.type === "none") saved = "none";
    else if (prior.type === "plugin_slot") {
      const slotKey = prior.parentPluginId + "." + prior.slot;
      if (plugin.compatibleSlots.includes(slotKey)) saved = slotKey;
      else stalePrior = true;
    } else if (prior.type === "sibling" || prior.type === "relative") {
      const candidateIndex = plugin.candidates.findIndex(item => samePlacement(item, prior));
      if (candidateIndex >= 0) saved = String(candidateIndex + 1);
      else if (samePlacement(placement, prior)) saved = "auto";
      else stalePrior = true;
    }
  }
  if (stalePrior) process.stdout.write(messages.pluginReselect + "\n");
  const choice = option ?? (shouldPrompt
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
