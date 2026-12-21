import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { assertNoSymbolicLinkTraversal } from "./source-registry/path-policy";

export const PLUGIN_OWNERSHIP_FILE = "plugin-ownership.json";
// Creator policy applies even when the installed package still ships a snapshot
// for syncing previously owned source. It does not change source ownership.
export function pluginSourceTakeoverRestriction(pluginId: string): string | undefined {
  return pluginId === "a2ui"
    ? "A2UI source takeover is unavailable. Customize components in the project application or edit an existing project-owned implementation."
    : undefined;
}

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const entry = z.strictObject({
  pluginId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/u),
  directory: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/u),
  package: z.strictObject({ name: z.literal("@za38.03/agent-ui-plugins"), version: z.string().min(1) }),
  implementationRoot: z.literal("source").optional(),
  /** Describes the imported application contract, never the current source. */
  applicationContractHash: hash.optional(),
  pluginVersion: z.string().min(1), catalogHash: hash,
  approvedPlanHash: hash, lastSyncPlanHash: hash.optional(), origins: z.record(z.string(), z.string()), sharedDependencies: z.array(z.string()),
  compatibility: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/u), z.number().int().positive()).refine(value => Object.keys(value).length > 0),
});
const schema = z.strictObject({ schemaVersion: z.literal(1), plugins: z.record(z.string(), entry) });
export type PluginSourceOwnership = z.infer<typeof schema>;
export async function readPluginSourceOwnership(metadataRoot: string): Promise<PluginSourceOwnership> {
  await assertNoSymbolicLinkTraversal(metadataRoot, PLUGIN_OWNERSHIP_FILE);
  const bytes = await readFile(path.join(metadataRoot, PLUGIN_OWNERSHIP_FILE)).catch(error => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const input: unknown = bytes ? JSON.parse(bytes.toString("utf8")) : { schemaVersion: 1, plugins: {} };
  // Existing baseline data is obsolete; reads do not rewrite project metadata.
  if (input && typeof input === "object" && "plugins" in input && input.plugins && typeof input.plugins === "object") {
    for (const record of Object.values(input.plugins as Record<string, unknown>)) {
      if (record && typeof record === "object") delete (record as Record<string, unknown>).base;
    }
  }
  const ownership = schema.parse(input);
  for (const [id, record] of Object.entries(ownership.plugins)) {
    if (record.pluginId !== id || record.directory !== id) throw new Error("PLUGIN_OWNERSHIP_INVALID");
  }
  return ownership;
}

/** Keep untouched records, including provenance fields from older projects. */
export function withoutPluginOwnership(source: Buffer, ids: Iterable<string>): Buffer {
  const record = z.looseObject({ schemaVersion: z.literal(1), plugins: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(source.toString("utf8")) as unknown);
  let changed = false;
  for (const id of ids) {
    if (!Object.hasOwn(record.plugins, id)) continue;
    delete record.plugins[id];
    changed = true;
  }
  return changed ? Buffer.from(JSON.stringify(record, null, 2) + "\n") : source;
}
