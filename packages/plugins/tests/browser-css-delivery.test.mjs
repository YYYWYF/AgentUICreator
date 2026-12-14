import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

it("ships usable styles outside layers for both Tailwind entries and Plugin bundles", async () => {
  const entries = ["dist/styles-base.css", "dist/styles.css", "dist/navigation-menu/index.css", "dist/sources/takeover/composer/presentation.css"];
  for (const entry of entries) {
    const sheet = postcss.parse(await readFile(path.join(root, entry), "utf8"));
    const fallback = sheet.nodes.find(node => node.name === "supports" && node.params === "not (color: revert-layer)");
    expect(fallback, entry).toBeDefined();
    expect(fallback.toString()).not.toContain("@layer ");
    if (entry.startsWith("dist/styles")) {
      expect(fallback.toString()).toContain("--spacing:");
      expect(fallback.toString()).toContain("box-sizing: border-box");
      expect(fallback.toString()).toContain(".flex {");
    }
  }
});

it("delivers Chrome 94 colors and masks independently of the Host CSS target", async () => {
  const css = await readFile(path.join(root, "dist/theme/compact.css"), "utf8");
  expect(css).toContain("-webkit-mask:");
  expect(css).toContain("::-webkit-scrollbar-thumb");
  const files = ["dist/theme/shadcn-theme-presets.css", "dist/theme/agent-ui-violet-theme.css", "dist/theme/agent-ui-theme-extensions.css", "dist/theme/tailwind-theme.css", "dist/resources/registry/items/foundation/shell-assistant/files/application/shell/assistant-shell.css"];
  for (const file of files) {
    const sheet = postcss.parse(await readFile(path.join(root, file), "utf8"));
    sheet.walkDecls(declaration => {
      expect(declaration.value, `${file}:${declaration.prop}`).not.toMatch(/\b(?:oklch|oklab)\(/u);
      if (!declaration.value.includes("color-mix(")) return;
      let guarded = false;
      for (let parent = declaration.parent; parent; parent = parent.parent) {
        if (parent.type === "atrule" && parent.name === "supports" && parent.params.includes("color-mix(")) guarded = true;
      }
      expect(guarded, `${file}:${declaration.prop}`).toBe(true);
    });
  }
});

it("flattens source-takeover utility CSS for consumers without a Tailwind compiler", async () => {
  const directory = path.join(root, "dist/sources/takeover");
  for (const plugin of await readdir(directory)) {
    const file = path.join(directory, plugin, "presentation.css");
    const css = postcss.parse(await readFile(file, "utf8"));
    css.walkRules(rule => expect(rule.parent?.type, `${plugin}: ${rule.selector}`).not.toBe("rule"));
  }
});

it("adapts every mixed Generative UI surface without editing the upstream CSS", async () => {
  const upstream = postcss.parse(await readFile(path.join(root, "src/shared/upstream/assistant-ui/generative-ui/generative-ui.css"), "utf8"));
  const adapter = postcss.parse(await readFile(path.join(root, "src/shared/adapters/presentation/assistant-ui/generative-ui-compat.css"), "utf8"));
  const normalize = selector => selector.replace(/\s/gu, "");
  const fallbacks = new Map();
  adapter.walkRules(rule => fallbacks.set(normalize(rule.selector), new Set(rule.nodes.filter(node => node.type === "decl").map(node => node.prop))));
  upstream.walkRules(rule => {
    for (const declaration of rule.nodes.filter(node => node.type === "decl" && node.value.includes("color-mix("))) {
      expect(fallbacks.get(normalize(rule.selector))?.has(declaration.prop), `${rule.selector}: ${declaration.prop}`).toBe(true);
    }
  });
});
