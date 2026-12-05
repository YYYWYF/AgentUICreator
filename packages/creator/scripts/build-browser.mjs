import { build } from "vite";
import { fileURLToPath } from "node:url";
import { browserCssPlugin, browserCssTarget } from "../../../scripts/browser-css-compat.mjs";

// Build-time only. The installed CLI serves these files without Vite.
// A company Rsbuild configuration can replace this build while retaining dist/browser.
await build({
  configFile: false,
  root: fileURLToPath(new URL("../browser/", import.meta.url)),
  base: "./",
  css: { postcss: { plugins: [browserCssPlugin()] } },
  build: {
    target: browserCssTarget,
    cssTarget: browserCssTarget,
    outDir: fileURLToPath(new URL("../dist/browser/", import.meta.url)),
    emptyOutDir: true,
    rollupOptions: { input: {
      dock: fileURLToPath(new URL("../browser/dock.html", import.meta.url)),
    } },
  },
});

await build({
  configFile: false,
  root: fileURLToPath(new URL("../browser/", import.meta.url)),
  build: {
    target: browserCssTarget,
    outDir: fileURLToPath(new URL("../dist/browser/", import.meta.url)),
    emptyOutDir: false,
    lib: {
      entry: fileURLToPath(new URL("../browser/dock-client.ts", import.meta.url)),
      name: "AgentUICreatorDock", formats: ["iife"], fileName: () => "dock-client.js",
    },
  },
});
