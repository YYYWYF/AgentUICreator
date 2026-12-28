import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Filesystem/tooling cases share the same budget and concurrency as peer packages.
    testTimeout: 30_000,
    maxWorkers: 2,
    // The internal project-control module has its own resource-view setup,
    // and package scripts (*.test.mjs) run under node:test via scripts/test-workspace-ts.mjs.
    exclude: [...configDefaults.exclude, "operator/**", "scripts/**"],
    // These are Node tooling artifacts even when the importing UI test uses
    // jsdom. Preserve native import.meta.url for presets and installed assets.
    server: { deps: { external: [/[/\\]dist[/\\]operator[/\\]/] } },
  },
});
