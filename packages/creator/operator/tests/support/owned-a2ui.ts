import { cp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { PluginSourceOwnership } from "../../src/project/plugin-source-ownership";

/** Recreate an older disposable Host with local imports and an existing ownership record. */
export async function seedOwnedA2ui(root: string) {
  const directory = path.join(root, "src/agent-ui/plugins/a2ui");
  const catalog = createRequire(path.join(root, "package.json")).resolve("@za38.03/agent-ui-plugins/catalog.json");
  await cp(path.join(path.dirname(catalog), "sources/takeover/a2ui"), path.join(directory, "source"), { recursive: true });
  for (const [file, entry] of [["index.tsx", "index"], ["definition.ts", "definition"]] as const) {
    const location = path.join(directory, file);
    const source = await readFile(location, "utf8");
    await writeFile(location, source.replace("@za38.03/agent-ui-plugins/a2ui", `./source/${entry}`));
  }
  const ownership: PluginSourceOwnership = { schemaVersion: 1, plugins: { a2ui: {
    pluginId: "a2ui", directory: "a2ui", implementationRoot: "source",
    package: { name: "@za38.03/agent-ui-plugins", version: "0.0.18" }, pluginVersion: "0.0.1",
    catalogHash: "0".repeat(64), approvedPlanHash: "1".repeat(64), origins: {}, sharedDependencies: [],
    compatibility: { pluginSupport: 1, generativeUi: 1 },
  } } };
  await writeFile(path.join(root, ".agent-ui/plugin-ownership.json"), JSON.stringify(ownership), { flag: "wx" });
}
