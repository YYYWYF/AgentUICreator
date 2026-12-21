import { z } from "zod";
import { parseUIPluginManifest } from "../framework/contracts/ui-plugin";
import { createCustomPluginInputSchema } from "./create-custom-plugin";
import { planBusinessPluginInstall } from "./business-plugin";

export const businessTemplates = ["view", "action", "message", "container", "service"] as const;
const inputSchema = z.strictObject({
  pluginId: createCustomPluginInputSchema.shape.pluginId.refine(id => !id.endsWith("-")),
  template: z.enum(businessTemplates),
  npm: z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-zA-Z0-9_-]+)*$/u).optional(),
  member: z.string().regex(/^[A-Za-z_$][\w$]*$/u).optional(),
});
export type BusinessPluginInput = z.infer<typeof inputSchema>;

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
  if (!parsed.success || Boolean(raw.npm) !== Boolean(raw.member)) throw new Error("BUSINESS_PLUGIN_TEMPLATE_INVALID");
  const { pluginId, template, npm, member } = parsed.data;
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
  if (!npm) {
    json("locales/zh-CN.json", { label: action ? "操作" : message ? "消息" : "内容" });
    json("locales/en-US.json", { label: action ? "Action" : message ? "Message" : "Content" });
    add("locales/messages.ts", localeReader);
  }
  const body = npm ? "<Implementation locale={locale} />"
    : action ? '<button type="button">{messages(locale).label}</button>' : "<span>{messages(locale).label}</span>";
  add("index.tsx", `import { useLocaleCode${container ? ", type UIPluginComponentProps" : ""} } from "@za38.03/agent-ui-plugins";
${external || 'import { messages } from "./locales/messages";\n'}
export function PluginView(${container ? "{ renderSlot }: UIPluginComponentProps" : ""}) {
  const locale = useLocaleCode();
  return ${container ? `<section>${body}{renderSlot("content")}</section>` : body};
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
