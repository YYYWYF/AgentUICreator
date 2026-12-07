import type { ConversationToolkit } from "../../../plugin-api/index.js";
import { ConversationDefaultTool } from "../../../presentation.js";
import { composePresentEntry } from "../../../tools/composed-present-renderer.js";
import type { AppUIRuntimeModel } from "../../framework/contracts/app-ui-runtime-model.js";
import type { PluginRegistry } from "./PluginRegistry.js";

/** Compose named Tool UI renderers without creating another conversation runtime. */
export function resolvePluginConversationToolkit<TState>(
  model: AppUIRuntimeModel,
  registry: PluginRegistry<TState>,
  base: ConversationToolkit = {},
): ConversationToolkit {
  const result = { ...base };
  for (const instance of Object.values(model.pluginInstances).sort((a, b) => a.id.localeCompare(b.id))) {
    if (!instance.enabled) continue;
    const plugin = registry.get(instance.pluginId);
    for (const [name, entry] of Object.entries(plugin?.toolkit ?? {})) {
      if (!name || name.trim() !== name || (entry.type !== "backend" && entry.type !== "human") || entry.display !== "standalone" || !entry.render ||
          (entry.type === "human" && (!entry.description || !entry.parameters))) {
        throw new Error(`Invalid named Tool UI in plugin ${instance.pluginId}`);
      }
      if (Object.hasOwn(result, name)) {
        const hostEntry = result[name];
        if (name === "present" && entry.type === "backend" &&
            plugin?.manifest.capabilities?.includes("a2ui-surface-renderer") &&
            hostEntry && hostEntry === base.present) {
          result[name] = composePresentEntry(hostEntry, {
            Surface: entry.render, Host: hostEntry.render ?? ConversationDefaultTool,
          });
          continue;
        }
        throw new Error(`Duplicate Tool UI registration: ${name}`);
      }
      result[name] = entry;
    }
  }
  return result;
}
