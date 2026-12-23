import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { readPackageIdentity } from "../updates/package-identity.js";

/** Resolve from application code without executing any project modules. */
export async function resolveHostReactPackage(root: string, name: "react" | "react-dom") {
  const source = path.join(root, "src");
  const fromHost = createRequire(path.join(source, "index.tsx"));
  try {
    const file = fromHost.resolve(`${name}/package.json`);
    // Node also searches NODE_PATH, which can include Creator's own dependencies.
    // Require the same package to be reachable from the project's dependency tree.
    const installed = await readPackageIdentity(source, name);
    if (installed && path.relative(installed.root, await realpath(path.dirname(file))) === "") return installed;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!(error instanceof SyntaxError) && code !== "MODULE_NOT_FOUND" && code !== "ENOENT" &&
        code !== "ERR_PACKAGE_PATH_NOT_EXPORTED" && code !== "ERR_INVALID_PACKAGE_CONFIG" &&
        !(error instanceof Error && error.message === "UPDATE_INSTALLED_IDENTITY_INVALID")) throw error;
  }
  return undefined;
}
