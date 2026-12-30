import { readFile } from "node:fs/promises";
import path from "node:path";
import { readAgentUIProjectConfig, type ResolvedAgentUIProjectConfig } from "./project-mode";
import { assertNoSymbolicLinkTraversal } from "./source-registry/path-policy";
import { resolveAgentUIProjectPaths } from "./agent-ui-project-paths";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Admission is a tooling decision. Never install a mode router in production. */
export async function checkYstEligibility(root: string, pluginId: string, initialConfig?: ResolvedAgentUIProjectConfig) {
  if (pluginId !== "yst-login" && pluginId !== "auth-gate") return;
  const config = initialConfig ?? (await readAgentUIProjectConfig(root).catch((error: unknown) => {
    if (object(error) && (error.code === "EACCES" || error.code === "EPERM")) throw error;
    throw new Error("YST_SHELL_REVIEW_REQUIRED: " + (error instanceof Error ? error.message : "unknown"), { cause: error });
  })).config;
  if (pluginId === "yst-login" && config.mode !== "platform") {
    throw new Error("YST_STANDALONE_ONLY: keep Host login, Agent.user and business request credentials.");
  }
  const paths = resolveAgentUIProjectPaths(root, config);
  const model: unknown = JSON.parse(await readFile(paths.appUIModelPath, "utf8"));
  const providers = object(model) && Array.isArray(model.applicationPlugins) ? model.applicationPlugins : [];
  for (const item of providers) {
    if (!object(item) || item.enabled === false || item.pluginId === pluginId) continue;
    if (item.pluginId === "yst-login" || item.pluginId === "auth-gate") throw new Error("YST_PROVIDER_CONFLICT");
    if (pluginId !== "yst-login" || typeof item.pluginId !== "string" || !/^[a-z0-9-]+$/u.test(item.pluginId)) continue;
    const manifest = "plugins/" + item.pluginId + "/manifest.json";
    await assertNoSymbolicLinkTraversal(paths.sourceRoot, manifest);
    const text = await readFile(path.join(paths.sourceRoot, manifest), "utf8").catch((error: unknown) => {
      if (object(error) && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (text) {
      const value: unknown = JSON.parse(text);
      if (object(value) && object(value.application) && object(value.application.gate) &&
          value.application.gate.service === "auth.gate") throw new Error("YST_PROVIDER_CONFLICT");
    }
  }
}
