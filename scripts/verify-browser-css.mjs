import { parseArgs } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPnpmSync } from "./pnpm-process.mjs";
import { minimumChrome } from "./browser-css-compat.mjs";

const { values } = parseArgs({ options: { browser: { type: "string" }, "expect-major": { type: "string" } } });
const root = fileURLToPath(new URL("..", import.meta.url));
const result = spawnPnpmSync(["--filter", "@za38.03/agent-ui-creator-workbench", "exec", "playwright", "test", "-c", "playwright.browser-css.config.ts"], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    ...(values.browser ? { AGENT_UI_BROWSER_EXECUTABLE: path.resolve(values.browser), AGENT_UI_BROWSER_MAJOR: values["expect-major"] ?? String(minimumChrome) } : {}),
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
