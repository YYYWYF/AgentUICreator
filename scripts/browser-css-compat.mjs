import postcss from "postcss";
import { transform } from "lightningcss";

export const minimumChrome = 94;
export const browserCssTarget = `chrome${minimumChrome}`;
const targets = { chrome: minimumChrome << 16 };
const legacyLayers = "not (color: revert-layer)";
const colorSupport = "(color: color-mix(in srgb, black, white))";
const fixedColor = /\b(?:oklch|oklab|lab|lch|color)\([^()]*\)/gu;
const colors = new Map();

function legacyColor(value) {
  if (colors.has(value)) return colors.get(value);
  const output = transform({ code: Buffer.from(`.color { color: ${value}; }`), targets }).code.toString();
  const declaration = postcss.parse(output).nodes.find(node => node.type === "rule")?.nodes
    .find(node => node.type === "decl" && node.prop === "color");
  const result = declaration?.value ?? value;
  colors.set(value, result);
  return result;
}

// Only the generated utility selectors need a scope when lifted above Host
// styles. Preserve the component selectors that already name their boundary.
function scopeUtilities(node) {
  if (node.type === "rule") {
    node.selectors = node.selectors.map(selector =>
      /\b(?:agent-ui-root|agent-ui-conversation)\b/u.test(selector) ? selector :
        `:where(.agent-ui-root, .agent-ui-conversation) ${selector}`);
  } else if (node.type === "atrule" && !node.name.endsWith("keyframes")) {
    node.nodes?.forEach(scopeUtilities);
  }
}

// Chrome 94 discards entire @layer blocks. Copy only the compiled layers,
// in their declared order, without changing the cascade on newer browsers.
function layerFallback(root) {
  const layers = new Map();
  for (const node of root.nodes) {
    if (node.type !== "atrule" || node.name !== "layer") continue;
    for (const name of postcss.list.comma(node.params)) {
      if (!layers.has(name)) layers.set(name, []);
      if (node.nodes) layers.get(name).push(...node.nodes);
    }
  }
  const fallback = postcss.atRule({ name: "supports", params: legacyLayers });
  for (const [name, nodes] of layers) {
    for (const node of nodes) {
      const copy = node.clone();
      // Keep the scoped preflight below utility classes even without layers.
      if (name === "base" && copy.type === "rule") {
        copy.selector = copy.selector.replaceAll(":is(.agent-ui-root, .agent-ui-conversation)", ":where(.agent-ui-root, .agent-ui-conversation)");
      }
      if (name === "utilities") scopeUtilities(copy);
      fallback.append(copy);
    }
  }
  if (!fallback.nodes?.length) return undefined;
  // These units and individual transform properties arrived after layers.
  // Emit their equivalents separately so intermediate Chrome versions also
  // use them, while keeping the original utility classes for newer browsers.
  const motion = postcss.atRule({ name: "supports", params: "not (translate: 0)" });
  const viewport = postcss.atRule({ name: "supports", params: "not (height: 100dvh)" });
  for (const rule of fallback.nodes) {
    if (rule.type !== "rule") continue;
    for (const decl of rule.nodes) {
      if (decl.type !== "decl") continue;
      if (/^(?:min-|max-)?height$/u.test(decl.prop) && /\d[ds]vh\b/u.test(decl.value)) {
        viewport.append(rule.clone({ nodes: [decl.clone({ value: decl.value.replace(/([\d.]+)[ds]vh\b/gu, "$1vh") })] }));
      }
      if (decl.prop === "translate" && decl.value === "var(--tw-translate-x) var(--tw-translate-y)") {
        motion.append(rule.clone({ nodes: [decl.clone({ prop: "transform", value: "translate(var(--tw-translate-x, 0), var(--tw-translate-y, 0))" })] }));
      }
      if (decl.prop === "rotate" && /^-?[\d.]+deg$/u.test(decl.value)) {
        motion.append(rule.clone({ nodes: [decl.clone({ prop: "transform", value: `rotate(${decl.value})` })] }));
      }
    }
  }
  return postcss.root({ nodes: [fallback, motion, viewport].filter(block => block.nodes?.length) });
}

/** Tailwind expands the theme, reset and shared utilities only at the Host.
 * Build their legacy equivalent from the same source scan for published CSS. */
export function compileLayerFallback(compiled) {
  const fallback = layerFallback(postcss.parse(compiled));
  return fallback ? compileBrowserCss(fallback.toString()) : "";
}

/** Build tooling only. Keep the runtime independent of the consumer's CSS compiler. */
export function compileBrowserCss(source, filename = "agent-ui.css") {
  const root = postcss.parse(source, { from: filename });
  // Tailwind's @theme cannot contain generated @supports blocks. Convert fixed
  // palette values before compiling, including colors used inside var fallbacks.
  root.walkDecls(declaration => {
    declaration.value = declaration.value.replace(fixedColor, legacyColor);
  });
  const hasTailwindDirectives = root.nodes.some(node => node.type === "atrule" &&
    ["theme", "source", "reference", "utility", "custom-variant", "tailwind"].includes(node.name));
  if (!hasTailwindDirectives && !root.nodes.some(node => node.name === "supports" && node.params === legacyLayers)) {
    const fallback = layerFallback(root);
    if (fallback) root.append(fallback);
  }
  // A value containing var() can become invalid only at computed-value time;
  // merely placing a fallback declaration before color-mix() is insufficient.
  // Preserve the whole modern rule so shorthand/declaration order is unchanged.
  const rules = [];
  root.walkRules(rule => {
    if (!rule.nodes.some(node => node.type === "decl" && node.value.includes("color-mix("))) return;
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type === "atrule" && parent.name === "supports" && parent.params.includes("color-mix(")) return;
    }
    rules.push(rule);
  });
  for (const rule of rules) {
    const modern = postcss.atRule({ name: "supports", params: colorSupport });
    modern.append(rule.clone());
    rule.after(modern);
    rule.nodes.filter(node => node.type === "decl" && node.value.includes("color-mix("))
      .forEach(node => node.remove());
    if (rule.nodes.length === 0) rule.remove();
  }
  // Guard before optimization: optimizers may otherwise discard an earlier
  // custom-property fallback in favour of its syntactically valid modern value.
  return hasTailwindDirectives ? root.toString() : transform({
    filename, code: Buffer.from(root.toString()), targets,
  }).code.toString();
}

export function browserCssPlugin() {
  return {
    postcssPlugin: `agent-ui-${browserCssTarget}-css`,
    OnceExit(root) {
      const output = compileBrowserCss(root.toString(), root.source?.input.file);
      const normalized = postcss.parse(output, { from: root.source?.input.file });
      root.removeAll();
      root.append(normalized);
      // An empty layer becomes a layer-order statement. Its trailing semicolon
      // must survive concatenation with the next stylesheet in Vite.
      root.raws = normalized.raws;
    },
  };
}
