import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { API, Snapshot } from "typescript/unstable/sync";
import { afterEach, expect, it, vi } from "vitest";
import { operatorConfigForPaths } from "../src/project/agent-ui-project-paths";
import { inspectCreatorProjectForOpen } from "../src/project/creator-project-inspector";
import { collectPluginProjectFacts } from "../src/project/registry-generator";
import { createSourceRootProjectFixture } from "./support/source-root-project-fixture";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

it.each([true, false])("shares one snapshot across all three plugin checks (tsconfig=%s)", async configured => {
  const { projectRoot, paths } = await createSourceRootProjectFixture();
  roots.push(projectRoot);
  const configFile = path.join(projectRoot, "tsconfig.json");
  if (!configured) await rm(configFile);
  const file = path.join(paths.pluginsRoot, "foo", "definition.ts");
  const service = path.join(paths.sourceRoot, "services", "contract.ts");
  await mkdir(path.dirname(service), { recursive: true });
  await writeFile(service, 'export const SERVICE = "test.service";');
  await writeFile(file, `
    import { SERVICE } from "../../services/contract";
    import { defineDataMessageUI } from "@za38.03/agent-ui-plugins";
    export default { manifest: {}, Component: () => null, provides: [SERVICE],
      dataMessageUIs: [defineDataMessageUI({ name: "test.card", render: () => null })] };
  `);
  const update = vi.spyOn(API.prototype, "updateSnapshot");
  const dispose = vi.spyOn(Snapshot.prototype, "dispose");
  const close = vi.spyOn(API.prototype, "close");
  const collect = () => collectPluginProjectFacts(projectRoot, operatorConfigForPaths(paths), paths);
  const facts = await collect();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    openProjects: configured ? [configFile] : [],
    openFiles: [file, service],
  });
  expect(dispose).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(facts.declarations.plugins.find(item => item.pluginId === "foo")?.provides).toEqual(["test.service"]);
  expect(facts.assets.find(item => item.pluginId === "foo")?.dataMessageUINames).toEqual(["test.card"]);
  expect(facts.dataMessageUIIssues).toMatchObject([{ code: "DATA_MESSAGE_UI_MANIFEST_MISSING", pluginId: "foo" }]);

  await writeFile(file, "export const changed = true;");
  const next = await collect();
  expect(update).toHaveBeenCalledTimes(2);
  expect(next.definitionIssuesByPath.get("src/agent-ui/plugins/foo/definition.ts"))
    .toMatchObject([{ code: "selected-plugin-default-export-missing" }]);
});

it("releases the analysis when snapshot creation or inspection fails", async () => {
  const { projectRoot, paths } = await createSourceRootProjectFixture();
  roots.push(projectRoot);
  const collect = () => collectPluginProjectFacts(projectRoot, operatorConfigForPaths(paths), paths);
  const close = vi.spyOn(API.prototype, "close");
  const dispose = vi.spyOn(Snapshot.prototype, "dispose");
  vi.spyOn(API.prototype, "updateSnapshot").mockImplementationOnce(() => { throw new Error("open failed"); });
  await expect(collect()).rejects.toThrow("open failed");
  expect(close).toHaveBeenCalledOnce();
  vi.spyOn(Snapshot.prototype, "getDefaultProjectForFile").mockImplementationOnce(() => { throw new Error("read failed"); });
  await expect(collect()).rejects.toThrow("read failed");
  expect(dispose).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledTimes(2);
});

it("checks structure and recovery without opening a TypeScript snapshot on selection", async () => {
  const { projectRoot, paths } = await createSourceRootProjectFixture();
  roots.push(projectRoot);
  const update = vi.spyOn(API.prototype, "updateSnapshot");
  await writeFile(path.join(paths.metadataRoot, "init-transaction.json"), "{}");
  expect(await inspectCreatorProjectForOpen(projectRoot)).toMatchObject({
    status: "ready", warnings: [{ code: "AGENT_UI_INITIALIZATION_RECOVERY_REQUIRED" }],
  });
  await writeFile(paths.appUIModelPath, "{invalid");
  expect(await inspectCreatorProjectForOpen(projectRoot)).toMatchObject({
    status: "broken",
    issues: [{ code: "AGENT_UI_APP_UI_MODEL_INVALID" }, { code: "AGENT_UI_INITIALIZATION_POSTCONDITION_FAILED" }],
  });
  expect(update).not.toHaveBeenCalled();
});
