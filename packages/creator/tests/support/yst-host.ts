import { mkdtemp, cp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initializeAgentUIProject } from "@za38.03/agent-ui-creator/bootstrap";
import { createAgentUIInitializationHost, scaffoldReactAgentUIProject } from "@za38.03/agent-ui-creator/project/dev";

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

/** Compare effective application code, excluding transaction IDs, lockfiles and machine paths. */
export async function expectYstScaffoldParity(root: string, account: boolean) {
  const parent = await mkdtemp(path.join(tmpdir(), "YST 参考工作台 "));
  const reference = path.join(parent, "frontend");
  try {
    await scaffoldReactAgentUIProject({ projectRoot: reference, mode: "platform", locale: "zh-CN", ystLogin: { account } });
    for (const file of [
      "src/main.tsx", "src/AgentMount.tsx", "vite.config.ts", "src/agent-ui/app-ui.json",
      "src/agent-ui/plugins/registry.generated.ts", "src/agent-ui/plugins/yst-login/definition.ts",
      "src/agent-ui/services/auth/yst-client.ts", "src/agent-ui/services/auth/bootstrap-callback.ts",
      "src/agent-ui/services/hooks/useYstUser.ts", "src/agent-ui/services/hooks/useAuthSession.ts",
      "src/agent-ui/plugins/conversation-data-source/definition.ts", "src/agent-ui/services/conversations/data-source.ts",
      ...(account ? ["src/agent-ui/plugins/auth-account/definition.ts"] : []),
    ]) {
      const read = async (base: string) => (await readFile(path.join(base, file), "utf8"))
        .replaceAll("__AGENT_UI_LOCALE__", "zh-CN").replaceAll("\r\n", "\n");
      expect(await read(root), file).toBe(await read(reference));
    }
  } finally {
    await rm(parent, { recursive: true, force: true, maxRetries: 3 });
  }
}
