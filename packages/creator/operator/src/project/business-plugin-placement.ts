import type { PluginDefaultPlacement } from "../framework/contracts/ui-plugin.js";
import { buildLayoutRefIndex, type AppUIModel, type AppUIPluginLocation } from "../framework/contracts/app-ui-model";
import { assertPluginSlotDestination } from "./app-ui-operations";
import { nextPluginInstanceId } from "./plugin-commands";
import type { PluginAsset } from "./types";

export type BusinessPlacement = PluginDefaultPlacement | { type: "application" } | { type: "none" }
  | { type: "sibling"; anchorPluginId: string; relation: "before" | "after" };

/** Describe stable references only. Never transport an instance ID or layout path. */
export function sourcePlacements(pluginId: string, locations: AppUIPluginLocation[]): BusinessPlacement[] {
  const result: BusinessPlacement[] = [];
  for (const { plugin, target, index } of locations) {
    if (plugin.pluginId !== pluginId) continue;
    if (target.type === "plugin_slot") {
      const parent = locations.find(item => item.plugin.id === target.parentInstanceId);
      if (parent && parent.plugin.pluginId !== pluginId) {
        result.push({ type: "plugin_slot", parentPluginId: parent.plugin.pluginId, slot: target.slot });
      }
    } else if (target.type === "layout_slot") {
      const siblings = target.slotNode.plugins;
      const anchor = siblings[index - 1] ?? siblings[index + 1];
      if (anchor && anchor.pluginId !== pluginId) result.push({
        type: "sibling", anchorPluginId: anchor.pluginId, relation: index ? "after" : "before",
      });
    }
  }
  return result;
}

/** Resolve the same parent and slot contract used by the layout transaction. */
export function checkBusinessPlacement(
  placement: BusinessPlacement, manifest: PluginAsset["manifest"], locations: AppUIPluginLocation[], assets: PluginAsset[],
) {
  if (placement.type === "none" || placement.type === "application") return;
  const parentId = placement.type === "plugin_slot" ? placement.parentPluginId : placement.anchorPluginId;
  const parents = locations.filter(({ plugin }) => plugin.pluginId === parentId);
  const definitions = assets.filter(asset => asset.pluginId === parentId);
  const [parent] = parents;
  const [definition] = definitions;
  if (!parent || parent.plugin.enabled === false || parents.length !== 1 || !definition || definitions.length !== 1) {
    throw new Error("BUSINESS_PLUGIN_PARENT_UNAVAILABLE");
  }
  if (placement.type === "sibling") {
    if (parent.target.type !== "layout_slot") throw new Error("BUSINESS_PLUGIN_PARENT_UNAVAILABLE");
    return { sibling: { path: parent.target.slotPath, index: parent.index + Number(placement.relation === "after") } };
  }
  if (placement.type === "relative") return;
  assertPluginSlotDestination(parent.plugin, placement.slot, manifest.id, nextPluginInstanceId(manifest.id, locations), {
    pluginSlots: { [parentId]: definition.childSlots ?? {} },
    pluginCapabilities: new Map([[manifest.id, manifest.capabilities ?? []]]),
    pluginRequiresRenderScope: new Map([[manifest.id, manifest.requiresRenderScope === true]]),
  });
  return {
    afterPluginId: parent.plugin.slots?.[placement.slot]?.at(-1)?.pluginId,
    slot: { type: "plugin_slot" as const, parentInstanceId: parent.plugin.id, slot: placement.slot },
  };
}

/** Only expand a simple row with a known width floor and a flexible existing track. */
export function businessRowSpace(model: AppUIModel, anchorId: string, locations: AppUIPluginLocation[], size: unknown) {
  const width = typeof size === "number" ? size : typeof size === "string" && /^\d+(?:\.\d+)?px$/u.test(size) ? parseFloat(size) : 0;
  const target = locations.find(({ plugin }) => plugin.enabled && plugin.pluginId === anchorId)?.target;
  if (target?.type !== "layout_slot" || !(width > 0)) return;
  const { entries } = buildLayoutRefIndex(model.root);
  const anchor = entries.find(item => item.path === target.slotPath)?.parent;
  if (anchor?.type !== "panel" || !anchor.minWidth || anchor.width !== undefined || anchor.resizable) return;
  const row = entries.find(item => item.node === anchor)?.parent;
  if (row?.type !== "row" || row.responsive || row.children.length !== 1
    || (row.sizes && !["1fr", "minmax(0, 1fr)"].includes(String(row.sizes[0])))) return;
  const wrapper = entries.find(item => item.node === row)?.parent;
  if (wrapper?.type !== "panel" || !wrapper.minWidth || wrapper.collapsedWidth !== undefined) return;
  const gap = row.gap ?? 0;
  if (anchor.minWidth + gap + width > wrapper.minWidth) return;
  return "≥" + wrapper.minWidth + "px → ≥" + anchor.minWidth + "px + " + gap + "px + " + width + "px";
}
