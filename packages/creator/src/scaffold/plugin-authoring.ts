import path from "node:path";
import {
  businessTemplates, inspectBusinessPluginIds, isBusinessPluginFieldValid, planBusinessPluginCreation,
  type BusinessPlacement, type exportBusinessPlugin,
} from "@za38.03/agent-ui-creator/project/dev";
import { PluginInputError } from "./plugin-input.js";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import {
  createScaffoldPrompter, resolvePrompter, type Ask, type PromptOption, type ScaffoldPrompter,
} from "./prompts.js";

type Messages = typeof zhCN.scaffold;
type BusinessTemplate = (typeof businessTemplates)[number];

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

/** Create an interactive TTY prompter with automatic non-TTY line-input fallback. */
export function authoringPrompt(signal: AbortSignal, messages: Messages): ScaffoldPrompter {
  return createScaffoldPrompter({ signal, messages });
}

function invalidCreation(detail: string): never {
  throw new Error("BUSINESS_PLUGIN_TEMPLATE_INVALID", { cause: detail });
}

type InspectId = Awaited<ReturnType<typeof inspectBusinessPluginIds>>;

function pluginIdIssue(value: string, messages: Messages, inspect?: InspectId): PluginInputError | undefined {
  if (!isBusinessPluginFieldValid("pluginId", value)) {
    // Suggest a portable spelling without silently changing the plugin identity.
    const suggestion = value.replace(/([A-Z])([A-Z][a-z])/gu, "$1-$2")
      .replace(/([a-z0-9])([A-Z])/gu, "$1-$2").replace(/[ _]+/gu, "-").toLowerCase();
    const hint = isBusinessPluginFieldValid("pluginId", suggestion) && !inspect?.(suggestion)
      ? messages.pluginIdInvalid + " " + format(messages.pluginIdSuggestion, suggestion)
      : messages.pluginIdInvalid;
    return new PluginInputError("BUSINESS_PLUGIN_TEMPLATE_INVALID", hint);
  }
  if (!inspect) return;
  const status = inspect(value);
  if (!status) return;
  const code = status === "official" ? "BUSINESS_PLUGIN_INVALID_SOURCE" : "BUSINESS_PLUGIN_CONFLICT";
  let hint = format(status === "official" ? messages.pluginIdOfficial : messages.pluginIdOccupied, value);
  for (let suffix = 2; suffix <= 10; suffix++) {
    const candidate = value + "-" + suffix;
    if (!isBusinessPluginFieldValid("pluginId", candidate)) break;
    if (!inspect(candidate)) {
      hint += " " + format(messages.pluginIdSuggestion, candidate);
      break;
    }
  }
  return new PluginInputError(code, hint);
}

export async function createPlugin(
  root: string, input: string | undefined, options: { template?: string; npm?: string; export?: string; "with-locales"?: boolean },
  askOrPrompter: Ask | ScaffoldPrompter, messages: Messages, signal: AbortSignal,
) {
  const prompter = resolvePrompter(askOrPrompter);
  if (prompter.isInteractive) prompter.intro(messages.pluginCreateIntro);
  const wizard = input === undefined || options.template === undefined;
  // Read the project before rendering a TTY field, but let malformed arguments fail on their own.
  const inspect = input === undefined && prompter.isInteractive ? await inspectBusinessPluginIds(root) : undefined;
  const pluginId = input ?? await prompter.text({
    message: messages.pluginId, placeholder: "demo-plugin1",
    validate: value => pluginIdIssue(value, messages, inspect)?.hint,
  });
  const issue = pluginIdIssue(pluginId, messages, inspect);
  if (issue) throw issue;
  if (!inspect) {
    const conflict = pluginIdIssue(pluginId, messages, await inspectBusinessPluginIds(root));
    if (conflict) throw conflict;
  }
  const validateNpm = (value: string) => isBusinessPluginFieldValid("npm", value) ? undefined : messages.pluginNpmInvalid;
  const validateMember = (value: string) => isBusinessPluginFieldValid("member", value) ? undefined : messages.pluginMemberInvalid;
  // Clack retries in place. Arguments and piped answers must fail before consuming the next field.
  const check = (issue: string | undefined) => { if (issue) invalidCreation(issue); };
  const templateLabels: Record<BusinessTemplate, string> = {
    view: messages.pluginTemplateView,
    action: messages.pluginTemplateAction,
    message: messages.pluginTemplateMessage,
    container: messages.pluginTemplateContainer,
    service: messages.pluginTemplateService,
  };
  const templateHints: Record<BusinessTemplate, string> = {
    view: messages.pluginTemplateViewHint,
    action: messages.pluginTemplateActionHint,
    message: messages.pluginTemplateMessageHint,
    container: messages.pluginTemplateContainerHint,
    service: messages.pluginTemplateServiceHint,
  };
  const parseTemplate = (choice: string): BusinessTemplate => {
    const found = businessTemplates.find((key, index) => choice === key || choice === String(index + 1));
    if (!found) invalidCreation(messages.pluginTemplateInvalid.replace("{0}", businessTemplates.join(", ")));
    return found;
  };
  const template = options.template !== undefined
    ? parseTemplate(options.template)
    : await prompter.select<BusinessTemplate>({
      message: messages.pluginTemplateSelect,
      options: businessTemplates.map(key => {
        const disabled = key === "service" && options["with-locales"];
        return { value: key, label: templateLabels[key], disabled, hint: disabled ? messages.pluginServiceLocales : templateHints[key] };
      }),
      initialValue: "view",
      fallbackPrompt: messages.pluginTemplate,
      fallbackDefault: "1",
      parseFallback: parseTemplate,
    });
  if (template === "service" && options["with-locales"]) invalidCreation(messages.pluginServiceLocales);
  let npm: string;
  if (options.npm !== undefined) {
    npm = options.npm;
  } else if (wizard && prompter.isInteractive) {
    const sourceMode = await prompter.select<"local" | "npm">({
      message: messages.pluginSourceSelect,
      options: [
        { value: "local", label: messages.pluginSourceLocal, hint: messages.pluginSourceLocalHint },
        { value: "npm", label: messages.pluginSourceNpm, hint: messages.pluginSourceNpmHint },
      ],
      initialValue: "local",
      fallbackPrompt: messages.pluginNpm,
      parseFallback: answer => (answer ? "npm" : "local"),
    });
    npm = sourceMode === "npm"
      ? await prompter.text({
        message: messages.pluginNpmPrompt,
        placeholder: "@acme/my-widget",
        validate: value => (value ? validateNpm(value) : messages.pluginNpmRequired),
      })
      : "";
  } else {
    npm = wizard ? await prompter.text({ message: messages.pluginNpm }) : "";
  }
  if (npm || options.npm !== undefined) check(validateNpm(npm));
  const member = options.export ?? (npm && wizard
    ? await prompter.text({ message: messages.pluginMember, placeholder: "MyWidget", validate: validateMember })
    : "");
  if (Boolean(npm) !== Boolean(member)) invalidCreation(messages.pluginNpmPair);
  if (member || options.export !== undefined) check(validateMember(member));
  const plan = await planBusinessPluginCreation(root, {
    pluginId, template, ...(npm && { npm }), ...(member && { member }), ...(options["with-locales"] && { withLocales: true }),
  });
  if (prompter.isInteractive) {
    const previewLines = [
      `${messages.pluginCreateFieldId}：${pluginId}`,
      `${messages.pluginCreateFieldTemplate}：${templateLabels[template]}（${template}）`,
      `${messages.pluginCreateFieldSource}：${npm ? `${npm} (${member})` : messages.pluginLocal}`,
      `${messages.pluginCreateFieldTarget}：${plan.target}/`,
      ...(template !== "service"
        ? [`${messages.pluginCreateFieldLocales}：${options["with-locales"] ? messages.pluginCreateLocalesEnabled : messages.pluginCreateLocalesDisabled}`]
        : []),
    ];
    prompter.note(previewLines.join("\n"), messages.pluginCreatePreviewTitle);
  } else {
    process.stdout.write(`${plan.target}/    ${template}    ${npm || messages.pluginLocal}\n`);
  }
  if (wizard && !await prompter.confirm({ message: messages.pluginCreateConfirm, initialValue: true })) {
    if (prompter.isInteractive) prompter.info(messages.pluginOperationCancelled);
    else process.stdout.write(messages.pluginOperationCancelled + "\n");
    return;
  }
  signal.throwIfAborted();
  const spin = prompter.isInteractive ? prompter.spinner(messages.pluginSpinCreating) : undefined;
  try {
    await plan.apply();
    spin?.stop(messages.pluginSpinCreatingDone);
  } catch (error) {
    spin?.error();
    throw error;
  }
  if (prompter.isInteractive) {
    const targetDir = `${plan.target}/`;
    const pluginsDir = path.posix.dirname(plan.target);
    const sourceRoot = path.posix.dirname(pluginsDir);
    const registryPath = path.posix.join(pluginsDir, "registry.generated.ts");
    const layoutPath = path.posix.join(sourceRoot, "app-ui.json");
    const entryFile = template === "service" ? "index.ts" : "index.tsx";
    const doneSections = [
      [
        `${messages.pluginCreateFieldId}：${pluginId}`,
        `${messages.pluginCreateFieldTarget}：${targetDir}`,
      ].join("\n"),
      [
        messages.pluginCreateDoneSummaryTitle,
        `  ${format(messages.pluginCreateDoneFiles, entryFile)}`,
        `  ${format(messages.pluginCreateDoneRegistry, registryPath)}`,
        `  ${format(messages.pluginCreateDoneLayout, layoutPath)}`,
      ].join("\n"),
      [
        messages.pluginCreateDoneNextTitle,
        `  ${format(messages.pluginCreateDoneNextEdit, targetDir)}`,
        `  ${format(messages.pluginCreateDoneNextPlace, layoutPath)}`,
        `  ${messages.pluginCreateDoneNextPack}`,
      ].join("\n"),
    ];
    prompter.note(doneSections.join("\n\n"), messages.pluginCreateDoneTitle);
    prompter.outro(messages.pluginCreateOutro);
  } else {
    process.stdout.write(messages.pluginCreated + " " + pluginId + "\n");
  }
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
    case "plugin_slot": return `${messages.pluginPlacement}：${placement.parentPluginId} → ${placement.slot}`;
    case "sibling": return `${messages.pluginPlacementSibling}：${relations[placement.relation]} ${placement.anchorPluginId}`;
    default: return `${messages.pluginPlacementRelative}：${relations[placement.relation]} ${placement.anchorPluginId}`;
  }
}

export async function choosePlacement(
  plugin: Awaited<ReturnType<typeof exportBusinessPlugin>>, messages: Messages, askOrPrompter: Ask | ScaffoldPrompter,
  option: string | undefined, wizard: boolean, prior?: BusinessPlacement,
) {
  const prompter = resolvePrompter(askOrPrompter);
  const instance = plugin.composition.instances[0]!;
  const placement = instance.placement;
  const labels: Record<string, string> = {
    declared: messages.pluginDeclared, layout: messages.pluginLayout, none: messages.pluginNotFound, application: messages.pluginApplication,
  };
  const suggested = placement.type === "none" || placement.type === "application" ? "" : "    " + describePlacement(placement, messages);
  if (!prompter.isInteractive) {
    process.stdout.write(labels[plugin.origin]! + suggested + "\n");
  }
  if (placement.type === "application") {
    if (option) throw new Error(messages.pluginHelp);
    return;
  }
  const showCandidates = plugin.candidates.length > 1 || (prior?.type === "sibling" && samePlacement(placement, prior));
  const shouldPrompt = wizard || (placement.type === "none" && Boolean(process.stdin.isTTY || prompter.isInteractive));
  if (!prompter.isInteractive) {
    if (showCandidates) {
      plugin.candidates.forEach((item, i) => process.stdout.write(`${i + 1}. ${describePlacement(item, messages)}\n`));
    }
    if (!option && shouldPrompt && plugin.compatibleSlots.length) {
      process.stdout.write(messages.pluginSlots + " " + plugin.compatibleSlots.join(", ") + "\n");
    }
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
  if (stalePrior) prompter.warn(messages.pluginReselect);
  const defaultChoice = saved ?? (placement.type === "none" ? "none" : "auto");
  let choice: string;
  if (option !== undefined) {
    choice = option;
  } else if (shouldPrompt) {
    const selectOptions: PromptOption[] = [];
    if (placement.type !== "none") {
      selectOptions.push({
        value: "auto",
        label: messages.pluginPlacementAuto,
        hint: `${labels[plugin.origin]!} · ${describePlacement(placement, messages)}`,
      });
    }
    if (showCandidates) {
      plugin.candidates.forEach((item, i) => {
        selectOptions.push({ value: String(i + 1), label: describePlacement(item, messages) });
      });
    }
    for (const slotKey of plugin.compatibleSlots) {
      selectOptions.push({ value: slotKey, label: slotKey, hint: messages.pluginSlots });
    }
    selectOptions.push({ value: "none", label: messages.pluginPlacementNoneOption });
    choice = await prompter.select({
      message: messages.pluginPlacementSelect.replace("{0}", instance.pluginId),
      options: selectOptions,
      initialValue: defaultChoice,
      fallbackPrompt: messages.pluginChoosePlacement,
      fallbackDefault: defaultChoice,
      parseFallback: answer => answer,
    });
  } else {
    choice = "auto";
  }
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
    lines.push(`${messages.pluginLocales}${localization.supportedLocales.join(", ")}（${messages.pluginFallback}${localization.defaultLocale}）`);
    if (localization.supportedLocales.length === 1) lines.push(messages.pluginSingleLanguage);
    if (missing.length) lines.push(messages.pluginMissingTranslations + missing.join(", "));
  }
  if (dependencies.length) lines.push(messages.pluginExternal + dependencies.map(item => item.name).join(", "));
  return lines;
}
