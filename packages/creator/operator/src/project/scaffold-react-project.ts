import { initializeYstHost, ystPreset } from "./yst-login.js";
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { createDefaultAgentUIPresetRegistry, initializeAgentUIProject, type AgentUIMode } from "../bootstrap/index.js";
import { loadAgentUISourceRegistry } from "../source-catalog/index.js";
import { parseAppUIModel } from "../framework/contracts/app-ui-model.js";
import { resolveAgentUISourceItems } from "./source-registry/installer.js";
import { createAgentUIInitializationHost } from "./bootstrap-host.js";
import { ownPackageIdentity, readPackageIdentity } from "../updates/package-identity.js";

export interface ScaffoldAgentUIConnection {
  endpoint: string;
  origin?: string;
}

export interface ScaffoldReactProjectInput {
  projectRoot: string;
  mode: AgentUIMode;
  ystLogin?: { account: boolean };
  locale: "en-US" | "zh-CN";
  creatorConfigRoot?: "." | "..";
  /** The workspace reserved this new, empty root with an exclusive mkdir. */
  projectRootCreated?: true;
  connection?: ScaffoldAgentUIConnection;
}

const hostManifestSchema = z.object({
  name: z.string(), private: z.literal(true), type: z.literal("module"),
  scripts: z.record(z.string(), z.string()),
  dependencies: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
});

/** Copy the complete, package-owned Host and reuse canonical UI initialization.
 * Creation is filesystem-only: it never resolves a package manager or installs. */
export async function scaffoldReactAgentUIProject(input: ScaffoldReactProjectInput) {
  if (input.ystLogin && input.mode !== "platform") throw new Error("YST_STANDALONE_REQUIRED");
  const creator = await ownPackageIdentity("@za38.03/agent-ui-creator");
  const templateRoot = path.join(creator.root, "templates", "agent-ui-host");
  const manifest = hostManifestSchema.parse(JSON.parse(await readFile(path.join(templateRoot, "package.json"), "utf8")));
  manifest.scripts["dev:creator"] = manifest.scripts["dev:creator"]!.replace("__CREATOR_CONFIG_ROOT__", input.creatorConfigRoot ?? ".");
  manifest.devDependencies[creator.name] = creator.version;

  const registry = await loadAgentUISourceRegistry();
  const preset = createDefaultAgentUIPresetRegistry(parseAppUIModel).get(input.mode + "/default");
  const { ystLogin } = input;
  const additionalSourceItems = ystLogin ? ["plugin/yst-login", ...(ystLogin.account ? ["plugin/auth-account"] : [])] : [];
  for (const item of resolveAgentUISourceItems(registry, [...(preset.sourceItems ?? []), ...additionalSourceItems])) {
    for (const [name, required] of Object.entries(item.packages ?? {})) {
      if (name in manifest.dependencies || name in manifest.devDependencies) continue;
      const identity = name.startsWith("@za38.03/agent-ui-") ? await readPackageIdentity(creator.root, name) : undefined;
      manifest.dependencies[name] = identity?.version ?? required;
    }
  }

  const root = path.resolve(input.projectRoot);
  if (input.projectRootCreated) {
    const info = await lstat(root);
    if (!info.isDirectory() || info.isSymbolicLink() || (await readdir(root)).length) {
      throw Object.assign(new Error("ZA38_PROJECT_ROOT_NOT_EMPTY"), { code: "EEXIST" });
    }
  } else await mkdir(root);
  async function copyDirectory(relative: string): Promise<void> {
    const source = path.join(templateRoot, ...relative.split("/"));
    for (const entry of await readdir(source, { withFileTypes: true })) {
      const logicalPath = path.posix.join(relative, entry.name);
      const target = path.join(root, ...(logicalPath === "gitignore" ? ".gitignore" : logicalPath).split("/"));
      if (entry.isDirectory()) {
        await mkdir(target);
        await copyDirectory(logicalPath);
      } else if (entry.isFile()) {
        let content = await readFile(path.join(source, entry.name), "utf8");
        if (logicalPath === "package.json") content = JSON.stringify(manifest, null, 2) + "\n";
        else if (logicalPath === "src/backend-connection.json" && input.connection) content = JSON.stringify(input.connection, null, 2) + "\n";
        else content = content.replaceAll("__AGENT_UI_LOCALE__", input.locale);
        await writeFile(target, content, { flag: "wx" });
      } else throw new Error("ZA38_HOST_TEMPLATE_INVALID");
    }
  }
  await copyDirectory("");
  await initializeAgentUIProject({ projectRoot: root, mode: input.mode, sourceRoot: "src/agent-ui" }, {
    ...createAgentUIInitializationHost(),
    additionalSourceItems,
    parseAppUIModel: value => ystLogin ? ystPreset(parseAppUIModel(value), ystLogin) : parseAppUIModel(value),
  });
  if (ystLogin) await initializeYstHost(root);
  return { projectRoot: root };
}
