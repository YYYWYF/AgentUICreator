import { test } from "node:test";
import assert from "node:assert/strict";
import postcss from "postcss";
import { compileBrowserCss, browserCssPlugin, browserCssTarget, compileLayerFallback } from "./browser-css-compat.mjs";

test("keeps modern layers and supplies ordered, scoped rules for Chrome 94", () => {
  assert.equal(browserCssTarget, "chrome94");
  const styles = `
    @layer theme, base, utilities;
    @layer utilities {
      .flex { display: flex; }
      .icon { translate: var(--tw-translate-x) var(--tw-translate-y); }
      @media (min-width: 600px) { .panel { display: grid; } }
    }
    @layer base { :is(.agent-ui-root, .agent-ui-conversation) { margin: 0; } }
    @layer theme { :root { --spacing: .25rem; } }
    .outside { color: red; }
  `;
  const output = compileBrowserCss(styles);
  assert.match(output, /@layer utilities/u);
  assert.equal(compileBrowserCss(output), output);
  const legacy = compileLayerFallback(styles);
  assert.doesNotMatch(legacy, /@layer|\.outside/u);
  assert.match(legacy, /@supports not \(color: revert-layer\)/u);
  assert.match(legacy, /--spacing:[\s\S]*margin: 0[\s\S]*display: flex/u);
  assert.match(legacy, /:where\(\.agent-ui-root, \.agent-ui-conversation\) \.panel/u);
  assert.match(legacy, /transform: translate\(var\(--tw-translate-x, 0\), var\(--tw-translate-y, 0\)\)/u);
});

test("converts palette colors, prefixes masks and flattens CSS for Chrome 94", () => {
  for (const filename of ["C:\\Agent UI\\主题\\styles.css", "/Agent UI/主题/styles.css"]) {
    const output = compileBrowserCss('.root { --brand: oklch(.6 .2 280); mask: url("star.svg") center / contain no-repeat; & > .child { color: var(--brand, oklch(.6 .2 280)); } }', filename);
    assert.match(output, /-webkit-mask:/u);
    assert.doesNotMatch(output, /oklch\(|&\s*>/u);
    assert.match(output, /\.root\s*>\s*\.child/u);
  }
});

test("guards variable color-mix without losing legacy values or modern shorthand order", () => {
  const output = compileBrowserCss('.card { background: var(--card); background: color-mix(in srgb, var(--brand) 10%, var(--card)); background-color: var(--accent); --ring: var(--primary); --ring: color-mix(in oklab, var(--primary) 20%, transparent); }');
  const root = postcss.parse(output);
  const legacy = root.nodes.find(node => node.type === "rule");
  const modern = root.nodes.find(node => node.type === "atrule" && node.name === "supports");
  assert.ok(legacy);
  assert.doesNotMatch(legacy.toString(), /color-mix/u);
  assert.match(legacy.toString(), /--ring:\s*var\(--primary\)/u);
  assert.ok(modern);
  assert.match(modern.params, /color-mix/u);
  const declarations = modern.nodes[0].nodes.filter(node => node.type === "decl");
  assert.ok(declarations.findIndex(node => node.prop === "background" && node.value.includes("color-mix")) < declarations.findIndex(node => node.prop === "background-color"));
  assert.equal(compileBrowserCss(output), output);
});

test("preserves Tailwind directives and keeps theme palettes free of nested supports", () => {
  const output = compileBrowserCss('@import "tailwindcss/utilities.css" layer(utilities) source(none); @source "./plugins"; @theme { --color-accent: oklch(.6 .2 280); }');
  assert.match(output, /source\(none\)/u);
  assert.match(output, /@source/u);
  assert.doesNotMatch(output, /oklch\(|@supports/u);
});

test("preserves layer statement separators when Vite concatenates stylesheets", async () => {
  const result = await postcss([browserCssPlugin()]).process("@layer utilities {}", { from: undefined });
  assert.match(result.css, /@layer utilities;/u);
  const joined = postcss.parse(`${result.css}\n@layer properties { .x { color: red; } }`);
  assert.deepEqual(joined.nodes.map(node => node.name), ["layer", "layer"]);
  assert.equal(joined.nodes[0].params, "utilities");
  assert.equal(joined.nodes[1].params, "properties");
});

test("keeps the opacity of layered and unlayered Tailwind utilities", () => {
  const css = `@layer utilities {
    .label { color: var(--foreground);
      @supports (color: color-mix(in lab, red, red)) {
        color: color-mix(in oklab, var(--foreground) 35%, transparent);
      }
    }
    @media (hover: hover) {
      .row:hover { background-color: var(--foreground); }
      @supports (color: color-mix(in lab, red, red)) {
        .row:hover { background-color: color-mix(in oklab, var(--foreground) 3.5%, transparent); }
      }
    }
    .overlay { background-color: color-mix(in srgb, #000 50%, transparent) !important;
      @supports (color: color-mix(in lab, red, red)) {
        background-color: color-mix(in oklab, var(--color-black) 50%, transparent) !important;
      }
    }
    .chevron { rotate: calc(90deg * -1); }
    .press:active { --tw-scale-x: 90%; --tw-scale-y: 90%; scale: var(--tw-scale-x) var(--tw-scale-y); }
  }`;
  for (const compile of [compileBrowserCss, compileLayerFallback]) {
    const output = compile(css);
    assert.match(output, /transform: rotate\(-90deg\)/u);
    assert.match(output, /transform: translate.* scale\(\.9\)/u);
    assert.match(output, /color-mix\(in oklab, var\(--foreground\) 3\.5%, transparent\)/u);
    const sheet = postcss.parse(output);
    const legacy = sheet.nodes.find(node => node.params === "not (color: revert-layer)");
    const layered = sheet.nodes.find(node => node.params === "utilities" && node.nodes) ??
      sheet.nodes.find(node => node.params?.startsWith("not (color: color-mix"));
    for (const rules of [legacy, layered]) {
      assert.match(rules.toString(), /color: rgb\(var\(--agent-ui-rgb-foreground\) \/ calc\(35%/u);
      assert.match(rules.toString(), /@media \(hover: hover\)[\s\S]*\.row:hover\s*\{\s*background-color: rgb\(var\(--agent-ui-rgb-foreground\) \/ calc\(3\.5%/u);
      assert.match(rules.toString(), /background-color: #00000080 !important/u);
    }
    assert.equal(compileBrowserCss(output), output);
  }
});
