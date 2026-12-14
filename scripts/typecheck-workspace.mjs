import { prepareTypeScriptAuthoring, typescriptAuthoringReadyEnv } from "./prepare-typescript-authoring.mjs";
import { spawnPnpmSync } from "./pnpm-process.mjs";
import { fileURLToPath } from "node:url";
import { prepareHostPackages } from "./prepare-host-packages.mjs";
import { ensureExampleHost, exampleHosts } from "./prepare-example-host.mjs";

// Consumers read package declarations. Prepare them once before recursive checks,
// so Host pretypecheck hooks cannot concurrently rewrite the same dist directories.
await prepareTypeScriptAuthoring();
prepareHostPackages({ force: true, withMock: true });
for (const mode of Object.keys(exampleHosts)) await ensureExampleHost(mode);
process.exitCode = await (async () => {
  const result = spawnPnpmSync(["-r", "--workspace-concurrency=1", "--no-bail", "--if-present", "typecheck"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdio: "inherit",
    env: { ...process.env, [typescriptAuthoringReadyEnv]: "1" },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
})();
