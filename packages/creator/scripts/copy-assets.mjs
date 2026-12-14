import { chmod, copyFile, mkdir, rm, stat, readFile, writeFile } from "node:fs/promises";
import { compileBrowserCss } from "../../../scripts/browser-css-compat.mjs";

await mkdir(new URL("../dist/ui/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../dist/ui/creator-workbench.css", import.meta.url),
  compileBrowserCss(await readFile(new URL("../src/ui/creator-workbench.css", import.meta.url), "utf8")),
);
await mkdir(new URL("../dist/ui/components/", import.meta.url), { recursive: true });
for (const name of ["creator-ui.css", "LICENSE.md"]) {
  const source = new URL(`../src/ui/components/${name}`, import.meta.url);
  const target = new URL(`../dist/ui/components/${name}`, import.meta.url);
  if (name.endsWith(".css")) await writeFile(target, compileBrowserCss(await readFile(source, "utf8")));
  else await copyFile(source, target);
}
await mkdir(new URL("../dist/ui/setup/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../dist/ui/setup/creator-project-setup.css", import.meta.url),
  compileBrowserCss(await readFile(new URL("../src/ui/setup/creator-project-setup.css", import.meta.url), "utf8")),
);
await chmod(new URL("../dist/cli.js", import.meta.url), 0o755);
await chmod(new URL("../dist/za38-cli.js", import.meta.url), 0o755);

await copyFile(new URL("../src/mock-agent/builtins/context-retrieval-sample.json", import.meta.url), new URL("../dist/mock-agent/builtins/context-retrieval-sample.json", import.meta.url));
await copyFile(new URL("../src/mock-agent/builtins/tool-result-content-array-sample.json", import.meta.url), new URL("../dist/mock-agent/builtins/tool-result-content-array-sample.json", import.meta.url));

// Retain deferred demos only in the workspace, never in the npm payload.
for (const name of ["a2ui-form-controls", "a2ui-interactive-order"]) {
  for (const extension of [".js", ".js.map", ".d.ts", ".d.ts.map"]) {
    await rm(new URL(`../dist/mock-agent/builtins/${name}${extension}`, import.meta.url), { force: true });
  }
}

await mkdir(new URL("../dist/agent/", import.meta.url), { recursive: true });
await copyFile(new URL("../src/agent/prompts.json", import.meta.url), new URL("../dist/agent/prompts.json", import.meta.url));
const { cp } = await import("node:fs/promises");
await cp(new URL("../contracts/", import.meta.url), new URL("../dist/contracts/", import.meta.url), { recursive: true });

const documentationSource = new URL("../../../artifacts/creator-documentation/", import.meta.url);
const documentationDestination = new URL("../dist/documentation/", import.meta.url);
const hasDocumentation = await stat(documentationSource).then(() => true, error => {
  if (error.code === "ENOENT") return false;
  throw error;
});
await rm(documentationDestination, { recursive: true, force: true });
if (hasDocumentation) await cp(documentationSource, documentationDestination, { recursive: true });
