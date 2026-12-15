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
      const layered = sheet.nodes.find(node => node.params?.startsWith("not (color: color-mix") &&
        node.nodes?.some(child => child.name === "layer" && child.params === "utilities"));
      for (const rules of [fallback, layered]) {
        expect(rules?.toString(), entry).toContain("background-color: rgb(var(--agent-ui-rgb-foreground) / calc(10%");
        if (entry === "dist/styles.css") expect(rules.toString(), entry).toMatch(/:where\(\.agent-ui-root, \.agent-ui-conversation\) [^{}]+:hover:enabled\s*\{\s*background-color: rgb\(var\(--agent-ui-rgb-foreground\) \/ calc\(3%/u);
      }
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

it("derives opacity channels from the shipped palettes, including translucent and aliased colors", async () => {
  const readTheme = name => readFile(path.join(root, "dist/theme", name), "utf8");
  const presets = await readTheme("shadcn-theme-presets.css");
  expect(presets).toContain("--agent-ui-mix-muted-50: #f9f9fa");
  expect(presets).toContain("--agent-ui-mix-muted-50: #17171a");
  expect(presets).toContain("--agent-ui-rgb-foreground: 9 9 11");
  expect(presets).toContain("--agent-ui-rgb-foreground: 250 250 250");
  expect(presets).toContain("--agent-ui-alpha-border: 0.10");
  expect(presets).toContain("--agent-ui-alpha-input: 0.14");
  expect(await readTheme("agent-ui-violet-theme.css")).toContain("--agent-ui-rgb-primary: var(--agent-ui-rgb-agent-brand-solid)");
  expect(await readTheme("compact.css")).toContain("--agent-ui-rgb-foreground: 40 39 53");
});

it("ships flat CSS with opacity fallbacks for every source-takeover Plugin", async () => {
  const directory = path.join(root, "dist/sources/takeover");
  const catalog = JSON.parse(await readFile(path.join(root, "src/catalog/plugin-delivery.json"), "utf8"));
  expect((await readdir(directory)).sort()).toEqual(catalog.map(plugin => plugin.id).sort());
  for (const { id: plugin } of catalog) {
    const file = path.join(directory, plugin, "presentation.css");
    const css = postcss.parse(await readFile(file, "utf8"));
    if (plugin === "reasoning") {
      expect(css.toString()).toContain("var(--agent-ui-mix-muted-50)");
    }
    css.walkRules(rule => expect(rule.parent?.type, `${plugin}: ${rule.selector}`).not.toBe("rule"));
    css.walkDecls(decl => {
      if (!decl.value.startsWith("color-mix(in oklab, var(") || !decl.value.endsWith("%, transparent)")) return;
      const label = `${plugin}: ${decl.parent.selector} ${decl.prop}`;
      const fallback = decl.parent.parent.prev();
      expect(fallback?.selector, label).toBe(decl.parent.selector);
      const value = fallback.nodes.find(node => node.prop === decl.prop)?.value;
      const [, token, opacity] = /^color-mix\(in oklab, var\(--([\w-]+)(?:, [^)]+)?\) ([\d.]+)%, transparent\)$/u.exec(decl.value);
      if (token.startsWith("color-")) expect(value, label).toMatch(/^#(?:[a-f0-9]{4}|[a-f0-9]{8})$/u);
      else expect(value, label).toContain(`rgb(var(--agent-ui-rgb-${token}) / calc(${opacity}%`);
    });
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
