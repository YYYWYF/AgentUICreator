import { cp, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initializeAgentUIProject } from "@za38.03/agent-ui-creator/bootstrap";
import { createAgentUIInitializationHost } from "@za38.03/agent-ui-creator/project/dev";

const pkg = fileURLToPath(new URL("../../", import.meta.url));
export async function initializeYstHost(root: string) {
  await cp(path.join(pkg, "templates/agent-ui-host"), root, { recursive: true });
  const host = path.resolve(pkg, "../../examples/creator-host-sandbox");
  const manifest: unknown = JSON.parse(await readFile(path.join(host, "package.json"), "utf8"));
  await writeFile(path.join(root, "package.json"), JSON.stringify(Object.assign({}, manifest, { packageManager: "pnpm@8.12.0" })));
  await symlink(path.join(host, "node_modules"), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '6.0'\n");
  await initializeAgentUIProject({ projectRoot: root, mode: "platform", sourceRoot: "src/agent-ui" }, createAgentUIInitializationHost());
}
