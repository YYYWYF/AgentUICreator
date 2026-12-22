import { readFile } from "node:fs/promises";
import { readCurrentPluginSource } from "./current-plugin-source.js";
import { pathExists } from "./plugin-assets.js";
import { assertNoSymbolicLinkTraversal } from "./source-registry/path-policy.js";
import type { planBusinessDirectory } from "./business-plugin.js";

type Group = ReturnType<typeof planBusinessDirectory>;
export interface BusinessReference {
  businessId: string;
  pluginId: string;
  files: string[];
  resources: string[];
  dependencies: { name: string; range: string }[];
  sharedFrom?: string | undefined;
  layoutStatus: "placed" | "notPlaced" | "pendingManual";
}

function conflict(target: string): never {
  throw new Error("BUSINESS_PLUGIN_CONFLICT", { cause: target });
}

/** A record identifies the owner. Actual bytes, including the manifest and npm adapter, decide reuse. */
export async function checkBusinessImplementation(
  root: string, group: Group, businessId: string, references: BusinessReference[],
  resources: string[], dependencies: BusinessReference["dependencies"],
) {
  await assertNoSymbolicLinkTraversal(root, group.target);
  if (!references.length) {
    if (await pathExists(group.directory)) conflict(group.target);
    return;
  }
  const owner = references.find(ref => !ref.sharedFrom);
  if (!owner || references.some(ref => (ref.sharedFrom ?? ref.businessId) !== owner.businessId)) conflict(group.target);
  if (owner.businessId !== businessId && (resources.length || owner.resources.length)) {
    throw new Error("BUSINESS_PLUGIN_PRIVATE_RESOURCE", { cause: group.target });
  }
  const files = await readCurrentPluginSource(group.directory, name => !name.startsWith(".") && name !== "node_modules");
  if (files.size !== group.entries.length || group.entries.some(entry => !files.get(entry.relative)?.equals(entry.bytes))) {
    conflict(group.target);
  }
  for (const ref of references) {
    if (ref.files.length !== files.size || group.entries.some(entry => !ref.files.includes(group.target + "/" + entry.relative))
      || ref.resources.length !== resources.length || resources.some(file => !ref.resources.includes(file))
      || ref.dependencies.length !== dependencies.length || dependencies.some(dep => !ref.dependencies.some(
        old => old.name === dep.name && (ref.businessId !== businessId || old.range === dep.range),
      ))) conflict(group.target);
  }
  return owner.businessId;
}

/** Append new resources for supplemental selections without taking over untracked files. */
export async function businessResourceWrites(root: string, group: Group, owned: Set<string>) {
  await assertNoSymbolicLinkTraversal(root, group.target);
  const exists = await pathExists(group.directory);
  const recorded = [...owned].some(file => file.startsWith(group.target + "/"));
  if (exists !== recorded) conflict(group.target);
  if (!exists) return group;
  const entries: Group["entries"] = [];
  for (const entry of group.entries) {
    const target = group.target + "/" + entry.relative;
    await assertNoSymbolicLinkTraversal(root, target);
    if (owned.has(target)) {
      if (!await pathExists(entry.file) || !(await readFile(entry.file)).equals(entry.bytes)) conflict(target);
    } else {
      if (await pathExists(entry.file)) conflict(target);
      entries.push(entry);
    }
  }
  return { ...group, entries, extend: true };
}
