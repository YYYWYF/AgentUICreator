import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const provenance = [];
// Publish pure catalog data without requiring Node's newer JSON import syntax.
// Canonical manifests remain the only metadata owner; no Node helpers enter it.
await build({
  entryPoints: [path.join(root, "src/catalog/package-plugins.ts")],
  outfile: path.join(root, "dist/catalog/package-plugins.js"),
  bundle: true, packages: "external", format: "esm", platform: "neutral", target: "es2022",
});
// Bundle only these upstream adapters. React, Lexical and other project peers
// stay external; generated projects need only product public imports.
for (const [entry, dependency] of [
  ["lexical.tsx", "@assistant-ui/react-lexical"],
  ["generative-ui.ts", "@assistant-ui/generative-ui/react"],
]) {
  const upstream = path.dirname(require.resolve(dependency));
  const generative = entry === "generative-ui.ts";
  const license = generative ? await readFile(path.resolve(upstream, "../LICENSE"), "utf8") : undefined;
  const output = await build({
    entryPoints: [path.join(root, "src", entry)],
    banner: license ? { js: `/*! @assistant-ui/generative-ui\n${license} */` } : undefined,
    outfile: path.join(root, "dist", entry.replace(/\.tsx?$/, ".js")),
    bundle: true, packages: "external", format: "esm", platform: "browser",
    // Normalize bracket access to the dot form replaced by the Host bundler.
    define: generative ? { "process.env.NODE_ENV": "process.env.NODE_ENV" } : undefined,
    jsx: "automatic", sourcemap: true, metafile: true,
    plugins: [{ name: "package-owned-optional-adapter", setup(builder) {
      if (generative) {
        // The pinned renderer doesn't export its field hook. Bundle it together
        // with both the provider and the built-in controls, once, in this facade.
        builder.onResolve({ filter: /^@assistant-ui\/generative-ui\/(react|a2ui)$/ }, args =>
          ({ path: require.resolve(args.path), external: false }));
        builder.onResolve({ filter: /^\.\/internal\/generative-ui-binding\.js$/ }, () =>
          ({ path: path.join(upstream, "bindingContext.js") }));
        builder.onResolve({ filter: /\/styled-generative-ui\.js$/ }, () =>
          ({ path: path.join(root, "src/shared/upstream/assistant-ui/generative-ui/styled-generative-ui.tsx") }));
      }
      // Keep product modules shared with the root/source-owned presentation.
      // Bundling these would create private copies of Runtime/React contexts.
      builder.onResolve({ filter: /^\.{1,2}\// }, args => {
        const relative = path.relative(path.join(root, "src"), args.importer);
        if (args.importer && !relative.startsWith("..") && !path.isAbsolute(relative)) return { path: args.path, external: true };
      });
      builder.onResolve({ filter: /^@assistant-ui\/react-lexical$/ }, args =>
        args.path === dependency ? { path: require.resolve(dependency), external: false } : undefined);
    } }],
  });
  const manifest = JSON.parse(await readFile(path.resolve(upstream, "../package.json"), "utf8"));
  provenance.push({ entry, package: manifest.name, version: manifest.version, license: manifest.license, inputs: Object.keys(output.metafile.inputs) });
}
await writeFile(path.join(root, "dist/optional-adapters-provenance.json"), JSON.stringify(provenance, null, 2) + "\n");
