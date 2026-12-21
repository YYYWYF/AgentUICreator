// @vitest-environment node
import { execFile } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";
import { collectAppUIPluginLocations, parseAppUIModelJson } from "../src/framework/contracts/app-ui-model";
import { addAgentUIPlugin, setAgentUIPluginEnabled } from "../src/project/plugin-commands";
import { completePluginEnablement, preparePluginEnablement } from "../src/project/plugin-enablement";
import { resourcePaths } from "../src/project/optional-resource-paths";
import { repositoryRoot } from "./support/generated-project";
import { inspectOfficialAgentUIResourceCatalog } from "../src/project/official-resource-inspection";
import { installOfficialAgentUIResource } from "../src/project/install-official-agent-ui-resource";
import { seedOwnedA2ui } from "./support/owned-a2ui";
import { getAgentUIPluginSourceTargets } from "../src/project/plugin-source-commands";
import { planPluginSourceSync, syncPluginSource, planPluginSourceTakeover, takeoverPluginSource } from "../src/project/takeover-plugin-source";
import { PLUGIN_OWNERSHIP_FILE, readPluginSourceOwnership, withoutPluginOwnership } from "../src/project/plugin-source-ownership";
import { inspectAgentUISources } from "../src/project/source-registry/inspector";
import { sha256 } from "../src/project/source-registry/lock";
import { recoverPendingPluginPurge } from "../src/project/plugin-purge-transaction";
import { purgeUIPlugin } from "../src/project/plugin-purge";
import { writeGeneratedPluginRegistry } from "../src/generate-plugin-registry";
import { verifyUIProject } from "../src/verify-ui";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

it("removing ownership preserves unrelated records with legacy fields", () => {
  const other = { pluginId: "other", base: { path: "legacy" } };
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: 1, plugins: { other, a2ui: {} } }));
  expect(JSON.parse(withoutPluginOwnership(bytes, ["a2ui"]).toString())).toEqual({ schemaVersion: 1, plugins: { other } });
  expect(withoutPluginOwnership(bytes, ["absent"])).toBe(bytes);
});

it.each(["npm", "owned"])("A2UI supports explicit installation, disabling, removal and reinstallation (%s)", async ownership => {
  const root = await mkdtemp(path.join(tmpdir(), "A2UI 插件 "));
  roots.push(root);
  await promisify(execFile)(process.execPath, [
    path.join(repositoryRoot, "packages/creator/operator/tests/support/prepare-host.mjs"), root, repositoryRoot, "assistant",
  ]);
  const { paths, config } = await resourcePaths(root);
  const directory = path.join(paths.pluginsRoot, "a2ui");
  const registry = () => readFile(paths.generatedPluginRegistryPath, "utf8");
  const modelHash = async () => sha256(await readFile(paths.appUIModelPath));
  const status = async () => (await inspectOfficialAgentUIResourceCatalog(root)).find(item => item.id === "a2ui")?.status;
  const matches = async () => collectAppUIPluginLocations(parseAppUIModelJson(await readFile(paths.appUIModelPath, "utf8"))).filter(({ plugin }) => plugin.pluginId === "a2ui");
  const runPackages = async () => { throw new Error("Unexpected package-manager invocation"); };
  const packages = await readFile(path.join(root, "package.json"));
  expect(await status()).toBe("missing");
  const plan = await preparePluginEnablement(root, "a2ui");
  expect(plan.packages).toEqual([]);
  await completePluginEnablement(root, plan, runPackages);
  await addAgentUIPlugin(root, "a2ui");
  expect(await status()).toBe("ready");
  expect(await registry()).toContain("./a2ui/definition");
  expect(await readFile(path.join(directory, "definition.ts"), "utf8")).toContain("artifact:present:a2ui");
  if (ownership === "owned") {
    await seedOwnedA2ui(root);
    await expect(stat(path.join(directory, "source/presentation"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(directory, "source/adapters/a2ui.tsx"), "utf8")).toContain("from '@za38.03/agent-ui-plugins'");
  }
  const application = path.join(directory, "index.tsx");
  await appendFile(application, "\n// Project customization\n");
  const original = await readFile(application);
  const implementation = path.join(directory, "source/index.tsx");
  if (ownership === "owned") await appendFile(implementation, "\n// Local implementation\n");
  const targets = await getAgentUIPluginSourceTargets(root);
  expect(targets).toContain("composer");
  expect(targets).not.toContain("a2ui");
  const request = { pluginId: "a2ui" };
  const blocked = { code: "PLUGIN_SOURCE_UNAVAILABLE" };
  await expect(planPluginSourceTakeover(root, request)).rejects.toMatchObject(blocked);
  await expect(takeoverPluginSource(root, { ...request, planHash: "1".repeat(64) }, runPackages)).rejects.toMatchObject(blocked);
  expect(await readFile(application)).toEqual(original);
  if (ownership === "owned") {
    const local = await readFile(implementation, "utf8");
    expect(local).toContain("// Local implementation");
    const sync = await planPluginSourceSync(root, request);
    expect(sync.dependencyChanges).toEqual([]);
    expect(sync.mergeFiles.find(file => file.path === "index.tsx")?.local).toEqual(Buffer.from(local).toString("base64"));
    await syncPluginSource(root, { ...request, planHash: sync.planHash, resolutions: { "index.tsx": local } }, runPackages);
    expect((await readPluginSourceOwnership(paths.metadataRoot)).plugins.a2ui).toMatchObject({
      approvedPlanHash: "1".repeat(64), lastSyncPlanHash: sync.planHash,
    });
    expect(await readFile(application)).toEqual(original);
  } else {
    await expect(planPluginSourceSync(root, request)).rejects.toMatchObject({ code: "PLUGIN_SOURCE_SYNC_UNAVAILABLE" });
    await expect(stat(path.join(directory, "source"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readPluginSourceOwnership(paths.metadataRoot)).plugins.a2ui).toBeUndefined();
  }
  const instanceId = (await matches())[0]!.plugin.id;
  await setAgentUIPluginEnabled(root, instanceId, false, async change => {
    await writeFile(path.join(root, change.path), change.after);
    await writeGeneratedPluginRegistry(root);
    const verification = await verifyUIProject(root, config);
    expect(verification.errors).toEqual([]);
    return { verification };
  });
  expect(await status()).toBe("disabled");
  expect(await registry()).not.toContain("./a2ui/definition");
  expect(await installOfficialAgentUIResource(root, "a2ui", { runPackages })).toMatchObject({ reenabled: true });
  expect(await installOfficialAgentUIResource(root, "a2ui", { runPackages })).toMatchObject({ changed: false });
  expect(await readFile(application)).toEqual(original);
  expect(await matches()).toHaveLength(1);
  if (ownership === "owned") expect(await readFile(implementation, "utf8")).toContain("// Local implementation");
  const input = {
    pluginId: "a2ui", appUIModelHash: await modelHash(),
    sourceStateHash: (await inspectAgentUISources(root, config)).stateHash,
  };
  if (ownership === "owned") {
    const ownershipPath = path.join(paths.metadataRoot, PLUGIN_OWNERSHIP_FILE);
    const prior = await readFile(ownershipPath);
    await expect(purgeUIPlugin(root, input, { simulateCrashAfterMutation: 1 })).rejects.toThrow("Simulated purge crash");
    await recoverPendingPluginPurge(root, true);
    expect(await readFile(ownershipPath)).toEqual(prior);
    expect(await readFile(application)).toEqual(original);
  }
  const result = await purgeUIPlugin(root, input);
  expect(result.removedPluginIds).toEqual(["a2ui"]);
  expect(await matches()).toHaveLength(0);
  expect(await registry()).not.toContain("a2ui");
  expect(await status()).toBe("missing");
  await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await readPluginSourceOwnership(paths.metadataRoot)).plugins.a2ui).toBeUndefined();
  expect(await installOfficialAgentUIResource(root, "a2ui", { runPackages })).toMatchObject({ changed: true, reenabled: false });
  const reinstalled = await readFile(application, "utf8");
  expect(reinstalled).toContain("@za38.03/agent-ui-plugins/a2ui");
  expect(await getAgentUIPluginSourceTargets(root)).not.toContain("a2ui");
  expect(reinstalled).not.toContain("// Project customization");
  expect(await matches()).toHaveLength(1);
  expect(await readFile(path.join(root, "package.json"))).toEqual(packages);
}, 600_000);
