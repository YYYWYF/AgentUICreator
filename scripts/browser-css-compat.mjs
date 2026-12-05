import postcss from "postcss";
import { transform } from "lightningcss";

export const browserCssTarget = "chrome108";
const targets = { chrome: 108 << 16 };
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

/** Build tooling only. Keep the runtime independent of the consumer's CSS compiler. */
export function compileBrowserCss(source, filename = "agent-ui.css") {
  let root = postcss.parse(source, { from: filename });
  // Tailwind's @theme cannot contain generated @supports blocks. Convert fixed
  // palette values before compiling, including colors used inside var fallbacks.
  root.walkDecls(declaration => {
    declaration.value = declaration.value.replace(fixedColor, legacyColor);
  });
  const hasTailwindDirectives = root.nodes.some(node => node.type === "atrule" &&
    ["theme", "source", "reference", "utility", "custom-variant", "tailwind"].includes(node.name));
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
    postcssPlugin: "agent-ui-chrome108-css",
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
