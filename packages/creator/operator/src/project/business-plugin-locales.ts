import path from "node:path";
import ts from "typescript-ui-audit";

const locales = ["zh-CN", "en-US"] as const;
type Locale = typeof locales[number];
type Dictionary = Record<string, string>;

function placeholders(text: string) {
  return (text.match(/\{[\w.-]+\}/gu) ?? []).sort().join("|");
}

/** Inspect static resources without importing or evaluating project modules. */
export function inspectBusinessResources(pluginId: string, files: Map<string, Uint8Array>) {
  const fail = (file: string, key = ""): never => {
    throw new Error("BUSINESS_PLUGIN_LOCALE_INVALID", { cause: [pluginId, file, key].filter(Boolean).join(" / ") });
  };
  const packages = new Set<string>();
  const required = new Set<string>();
  const decoder = new TextDecoder();
  for (const [file, bytes] of files) {
    if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
    const text = decoder.decode(bytes);
    const module = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false);
    function visit(node: ts.Node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        if (specifier.startsWith(".")) {
          const relative = path.posix.join(path.posix.dirname(file), specifier);
          if (relative.startsWith("locales/") || relative === "locales") {
            const base = relative.replace(/\.js$/u, "");
            if (![relative, base + ".ts", base + ".tsx", base + ".js", base + "/index.ts"].some(key => files.has(key))) fail(file, specifier);
          }
        } else if (/^(?:@[\w.-]+\/)?[\w][\w.-]*(?:\/|$)/u.test(specifier) && !/^(?:react(?:-dom)?(?:\/|$)|@za38\.03\/agent-ui-)/u.test(specifier)) {
          packages.add(specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/"));
        }
      }
      if (ts.isPropertyAccessExpression(node) && ts.isCallExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "messages") {
        required.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(module);
  }
  const dependencies = [...packages].sort().map(name => ({ name }));
  const supportedLocales = locales.filter(locale => files.has(`locales/${locale}.json`));
  const [defaultLocale, other] = supportedLocales;
  if (!defaultLocale) return { dependencies, localization: undefined, missing: [] };
  function dictionary(locale: Locale): Dictionary {
    const file = `locales/${locale}.json`;
    let data: unknown;
    try { data = JSON.parse(decoder.decode(files.get(file))); }
    catch { return fail(file); }
    if (!data || typeof data !== "object" || Array.isArray(data)) return fail(file);
    for (const [key, value] of Object.entries(data)) {
      if (typeof value !== "string" || !value.trim()) fail(file, key);
    }
    return data as Dictionary;
  }
  const base = dictionary(defaultLocale);
  const translation = other && dictionary(other);
  if (!Object.keys(base).length) fail(`locales/${defaultLocale}.json`);
  for (const key of [...required, ...Object.keys(translation ?? {})]) {
    if (!Object.hasOwn(base, key)) fail(`locales/${defaultLocale}.json`, key);
  }
  const missing: string[] = [];
  if (translation) for (const [key, value] of Object.entries(base)) {
    if (!Object.hasOwn(translation, key)) missing.push(key);
    else if (placeholders(value) !== placeholders(translation[key]!)) fail(`locales/${other}.json`, key);
  }
  return { dependencies, localization: { defaultLocale, supportedLocales }, missing };
}
