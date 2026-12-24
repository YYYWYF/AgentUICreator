import { lstatSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { parseUIPluginManifest } from "../framework/contracts/ui-plugin";
import { officialPackagePlugin } from "../source-catalog/index.js";
import { projectRelativePath } from "./agent-ui-project-paths";
import { resourcePaths } from "./optional-resource-paths";
import { collectPluginAssets } from "./plugin-assets";
import { inspectPluginComposition } from "./plugin-commands";
import { assertNoSymbolicLinkTraversal } from "./source-registry/path-policy";
import { createCustomPluginInputSchema } from "./create-custom-plugin";
import { planBusinessPluginInstall } from "./business-plugin";

export const businessTemplates = ["view", "action", "message", "container", "service"] as const;
const inputSchema = z.strictObject({
  pluginId: createCustomPluginInputSchema.shape.pluginId.refine(id => !id.endsWith("-")),
  template: z.enum(businessTemplates),
  npm: z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-zA-Z0-9_-]+)*$/u).optional(),
  member: z.string().regex(/^[A-Za-z_$][\w$]*$/u).optional(),
  withLocales: z.boolean().optional(),
});
export type BusinessPluginInput = z.infer<typeof inputSchema>;

/** Use the same field constraints for CLI prompts and the final creation plan. */
export function isBusinessPluginFieldValid(field: "pluginId" | "npm" | "member", value: string): boolean {
  return inputSchema.shape[field].safeParse(value).success;
}

/** Read project identities once for synchronous prompts. The final plan rechecks the live project. */
export async function inspectBusinessPluginIds(root: string) {
  const { paths, config } = await resourcePaths(root);
  await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, paths.pluginsRoot));
  const [{ assets }, { locations }] = await Promise.all([
    collectPluginAssets(root, paths, config), inspectPluginComposition(root),
  ]);
  const ids = new Set([...assets.map(asset => asset.pluginId), ...locations.map(item => item.plugin.pluginId)]);
  return (id: string): "official" | "occupied" | undefined => {
    if (!isBusinessPluginFieldValid("pluginId", id)) return;
    if (officialPackagePlugin(id)) return "official";
    // Native lookup also covers incomplete directories, dangling links and case-insensitive volumes.
    const occupied = (() => {
      try { return lstatSync(path.join(paths.pluginsRoot, id), { throwIfNoEntry: false }) !== undefined; }
      catch { return true; }
    })();
    if (ids.has(id) || occupied) return "occupied";
    return undefined;
  };
}

const localeReader = `import zh from "./zh-CN.json";
import en from "./en-US.json";

const translations: Record<string, Partial<typeof zh>> = { "zh-CN": zh, "en-US": en };

export function messages(locale: string) {
  return { ...zh, ...translations[locale] };
}
`;

/** Generate project-owned source only. Service factories and components are public named exports. */
export function businessPluginFiles(raw: BusinessPluginInput) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success || Boolean(raw.npm) !== Boolean(raw.member) || (parsed.data.template === "service" && parsed.data.withLocales)) {
    throw new Error("BUSINESS_PLUGIN_TEMPLATE_INVALID");
  }
  const { pluginId, template, npm, member, withLocales = false } = parsed.data;
  const action = template === "action";
  const container = template === "container";
  const message = template === "message";
  const service = template === "service";
  const manifest = parseUIPluginManifest({
    id: pluginId, name: pluginId, description: pluginId, version: "1.0.0",
    capabilities: service ? ["headless"] : action ? ["conversation-composer-leading-action"] : ["business-content"],
    authoring: {
      intents: [pluginId],
      ...(action && { defaultPlacement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } }),
    },
    ...(message && { data: { messageUI: true } }),
    ...(container && { slots: { children: { content: {
      description: "Business content", cardinality: "many", optional: true, accepts: { anyOfCapabilities: ["business-content"] },
    } } } }),
  });
  const files = new Map<string, Uint8Array>();
  const add = (file: string, source: string) => files.set(file, Buffer.from(source));
  const json = (file: string, value: unknown) => add(file, JSON.stringify(value, null, 2) + "\n");
  json("manifest.json", manifest);
  const external = npm ? `import { ${member} as Implementation } from "${npm}";\n` : "";
  const implementation = service ? "createService" : "PluginView";
  const registration = service
    ? `  provides: ["${pluginId}"],\n  setup({ services }) { return services.provide("${pluginId}", createService()); },\n`
    : message ? `  dataMessageUIs: [defineDataMessageUI<unknown>({ name: "${pluginId}", render: PluginView })],\n` : "";
  add("definition.ts", `import { parseUIPluginManifest, type UIPluginDefinition } from "@za38.03/agent-ui-plugins/contracts";
${message ? 'import { defineDataMessageUI } from "@za38.03/agent-ui-plugins";\n' : ""}import manifest from "./manifest.json";
import { ${implementation} } from "./index";

const definition: UIPluginDefinition = {
  manifest: parseUIPluginManifest(manifest),
${registration}  Component: ${service || message ? "() => null" : "PluginView"},
};
export default definition;
`);
  if (service) {
    add("index.ts", npm ? external + "export const createService = Implementation;\n"
      : "export function createService() {\n  return { value: null as string | null };\n}\n");
    return files;
  }
  const defaultLabel = action ? "操作" : message ? "消息" : "内容";
  if (withLocales && !npm) {
    json("locales/zh-CN.json", { label: defaultLabel });
    json("locales/en-US.json", { label: action ? "Action" : message ? "Message" : "Content" });
    add("locales/messages.ts", localeReader);
  }
  const imports: string[] = [];
  if (withLocales) {
    imports.push(`import { useLocaleCode${container ? ", type UIPluginComponentProps" : ""} } from "@za38.03/agent-ui-plugins";`);
  } else if (container) {
    imports.push('import type { UIPluginComponentProps } from "@za38.03/agent-ui-plugins";');
  }
  if (npm) imports.push(external.trimEnd());
  else if (withLocales) imports.push('import { messages } from "./locales/messages";');
  const label = withLocales ? "{messages(locale).label}" : defaultLabel;
  const body = npm ? (withLocales ? "<Implementation locale={locale} />" : "<Implementation />")
    : action ? `<button type="button">${label}</button>` : `<span>${label}</span>`;
  const header = imports.length ? imports.join("\n") + "\n\n" : "";
  const localeLine = withLocales ? "  const locale = useLocaleCode();\n" : "";
  add("index.tsx", `${header}export function PluginView(${container ? "{ renderSlot }: UIPluginComponentProps" : ""}) {
${localeLine}  return ${container ? `<section>${body}{renderSlot("content")}</section>` : body};
}
`);
  return files;
}

/** Create and register without selecting an instance or initializing other plugins. */
export async function planBusinessPluginCreation(root: string, input: BusinessPluginInput) {
  return planBusinessPluginInstall(root, {
    pluginId: input.pluginId, files: businessPluginFiles(input), placement: { type: "none" },
  });
}
