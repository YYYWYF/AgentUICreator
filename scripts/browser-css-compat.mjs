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

// Semantic colors used with opacity modifiers, plus their palette aliases.
// Only generate channels for these tokens, never arbitrary Host variables.
const themeChannels = new Set([
  "background", "foreground", "border", "input", "destructive", "muted",
  "muted-foreground", "primary", "ring", "secondary", "sidebar-foreground",
  "agent-brand", "agent-brand-solid", "agent-brand-focus-border",
]);

// Tailwind v4 puts an opaque var() before its nested color-mix() rule.
// Match that pair inside utilities only. Leave authored fallbacks alone.
function utilityColors(root) {
  const replacements = new Set();
  for (const layer of root.nodes) {
    if (layer.name !== "layer" || layer.params !== "utilities" || !layer.nodes) continue;
    layer.walkAtRules("supports", guard => {
      if (!guard.params.includes("color-mix(")) return;
      // Hover media queries can be flattened to two adjacent rules.
      const previous = guard.prev();
      const paired = previous?.type === "rule" && guard.first?.type === "rule" &&
        previous.selector === guard.first.selector;
      const fallback = paired ? previous.last : previous;
      const modern = paired ? guard.first.first : guard.first;
      if (fallback?.type !== "decl" || modern?.type !== "decl" || fallback.prop !== modern.prop) return;
      // The reasoning fades and attachment dropzone mix two opaque colors.
      const blend = /color-mix\(in oklab,\s*var\(--color-(muted|accent)\) 50%,\s*var\(--color-background\)\)/u.exec(modern.value);
      if (blend && fallback.value.includes(`var(--color-${blend[1]})`)) {
        fallback.value = fallback.value.replace(`var(--color-${blend[1]})`, `var(--agent-ui-mix-${blend[1]}-50)`);
        replacements.add(fallback);
        return;
      }
      const match = /^color-mix\(in oklab, var\(--([\w-]+)(?:, [^)]+)?\) ([\d.]+)%, transparent\)$/u.exec(modern.value);
      if (!match) return;
      const [, token, percent] = match;
      if (fallback.value === `var(--${token})` && themeChannels.has(token)) {
        // A dark border/input can already be translucent before the modifier.
        fallback.value = `rgb(var(--agent-ui-rgb-${token}) / calc(${percent}% * var(--agent-ui-alpha-${token}, 1)))`;
      } else if (fallback.value.startsWith("color-mix(in srgb, ") && !fallback.value.includes("var(")) {
        fallback.value = legacyColor(fallback.value);
      } else return;
      replacements.add(fallback);
    });
  }
  return replacements;
}

// Derive channels from the compiled palette, including compact overrides.
// An alias must follow the same local theme as its original custom property.
export function compileThemeCss(source, filename) {
  const sheet = postcss.parse(compileBrowserCss(source, filename));
  sheet.walkRules(rule => {
    if (!rule.nodes.some(node => node.prop === "--foreground")) return;
    // Resolve local aliases before converting the opaque Oklab blends. The
    // compact palette only overrides individual channels and inherits these.
    const palette = new Map(rule.nodes.map(node => [node.prop, node.value]));
    const background = palette.get("--background");
    if (background) {
      for (const [name, percentages] of [["muted", [50]], ["accent", [50]], ["primary", [7, 18, 22, 32]]]) {
        let color = palette.get(`--${name}`);
        const visited = new Set();
        while (color?.startsWith("var(") && !visited.has(color)) {
          visited.add(color);
          color = palette.get(color.slice(4, -1));
        }
        if (!color?.startsWith("#")) continue;
        for (const percent of percentages) {
          rule.append({
            prop: `--agent-ui-mix-${name}-${percent}`,
            value: legacyColor(`color-mix(in oklab, ${color} ${percent}%, ${background})`),
          });
        }
      }
    }
    for (const decl of [...rule.nodes]) {
      if (decl.type !== "decl" || !decl.prop.startsWith("--")) continue;
      const name = decl.prop.slice(2);
      if (!themeChannels.has(name)) continue;
      const alias = /^var\(--([\w-]+)\)$/u.exec(decl.value);
      if (alias) {
        rule.append({ prop: `--agent-ui-rgb-${name}`, value: `var(--agent-ui-rgb-${alias[1]})` });
        rule.append({ prop: `--agent-ui-alpha-${name}`, value: `var(--agent-ui-alpha-${alias[1]}, 1)` });
        continue;
      }
      if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu.test(decl.value)) continue;
      const hex = decl.value.length <= 5 ? decl.value.slice(1).replace(/./gu, "$&$&") : decl.value.slice(1);
      const [r, g, b, alpha = 255] = hex.match(/../gu).map(byte => Number.parseInt(byte, 16));
      rule.append({ prop: `--agent-ui-rgb-${name}`, value: `${r} ${g} ${b}` });
      rule.append({ prop: `--agent-ui-alpha-${name}`, value: String(alpha / 255) });
    }
  });
  return sheet.toString();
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
      // Tailwind emits negative angles as calc(90deg * -1) before optimization.
      if (decl.prop === "rotate" && /^(?:-?[\d.]+deg|calc\([\d.]+deg \* -1\))$/u.test(decl.value)) {
        motion.append(rule.clone({ nodes: [decl.clone({ prop: "transform", value: `rotate(${decl.value})` })] }));
      }
      if (decl.prop === "scale") {
        const factor = decl.value === "var(--tw-scale-x) var(--tw-scale-y)"
          ? rule.nodes.find(node => node.prop === "--tw-scale-x")?.value
          : decl.value;
        if (factor && /^[\d.]+%?$/u.test(factor)) {
          const scale = factor.endsWith("%") ? Number.parseFloat(factor) / 100 : factor;
          motion.append(rule.clone({ nodes: [decl.clone({ prop: "transform", value: `translate(var(--tw-translate-x, 0), var(--tw-translate-y, 0)) scale(${scale})` })] }));
        }
      }
    }
  }
  return postcss.root({ nodes: [fallback, motion, viewport].filter(block => block.nodes?.length) });
}

/** Tailwind expands the theme, reset and shared utilities only at the Host.
 * Build their legacy equivalent from the same source scan for published CSS. */
export function compileLayerFallback(compiled) {
  const root = postcss.parse(compiled);
  const colors = utilityColors(root);
  const fallback = layerFallback(root);
  if (!fallback) return "";
  // The Host expands Tailwind after publication. Chrome 99–110 uses those
  // layers but lacks color-mix. Replay just the corrected declarations at
  // the end of the same layer, preserving hover, dark and media conditions.
  const patch = postcss.atRule({ name: "supports", params: `not ${colorSupport}` });
  function copyColors(node, target) {
    if (colors.has(node)) target.append(node.clone());
    else if (node.nodes) {
      const copy = node.clone({ nodes: [] });
      for (const child of node.nodes) copyColors(child, copy);
      if (copy.nodes.length) target.append(copy);
    }
  }
  for (const layer of root.nodes) {
    if (layer.name === "layer" && layer.params === "utilities") copyColors(layer, patch);
  }
  if (patch.nodes?.length) {
    patch.nodes.forEach(scopeUtilities);
    fallback.append(patch);
  }
  return compileBrowserCss(fallback.toString());
}

/** Build tooling only. Keep the runtime independent of the consumer's CSS compiler. */
export function compileBrowserCss(source, filename = "agent-ui.css") {
  const root = postcss.parse(source, { from: filename });
  // Tailwind's @theme cannot contain generated @supports blocks. Convert fixed
  // palette values before compiling, including colors used inside var fallbacks.
  root.walkDecls(declaration => {
    declaration.value = declaration.value.replace(fixedColor, legacyColor);
  });
  utilityColors(root);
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
