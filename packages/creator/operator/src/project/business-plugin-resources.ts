import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { intersects, Range, validRange } from "semver";
import ts from "typescript-ui-audit";
import { projectRelativePath } from "./agent-ui-project-paths";
import { assertNoSymbolicLinkTraversal, assertSafeProjectRelativePath, resolveProjectPath } from "./source-registry/path-policy";
import { detectResourcePackageManager, ensureResourcePackages, resourcePackageConflicts, type ResourcePackageRunner } from "./ensure-resource-packages";
import { inspectAgentUIPackages } from "./source-registry/inspector";

type Files = Map<string, Uint8Array>;
export interface BusinessDependency { name: string; range?: string }
const logical = path.posix;
const roots = new Set(["shared", "services", "locales", "assets"]);
const npmName = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu;

function invalid(file: string): never {
  throw new Error("BUSINESS_PLUGIN_RESOURCE_INVALID", { cause: file });
}

/** Keep ZIP names portable. Neither the publisher nor the ZIP can choose a host directory. */
export function resourceDestination(id: string, file: string) {
  assertSafeProjectRelativePath(file, "Business resource");
  const [root, ...parts] = file.split("/");
  if (!roots.has(root!) || !parts.length || parts.some(part => !part || part.startsWith(".") || part === "node_modules" || /[:*?"<>|]/u.test(part))) invalid(file);
  const folder = root === "services" ? "services" : "shared";
  return logical.join(folder, "business", id, root === "shared" || root === "services" ? parts.join("/") : file);
}

interface Reference { start: number; end: number; value: string }

function references(file: string, source: string) {
  const refs: Reference[] = [];
  if (/\.(?:css|scss|less)$/iu.test(file)) {
    const pattern = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^"')\s;]+))\s*\)|@import\s+(?!url\s*\()(?:"([^"]+)"|'([^']+)')/giu;
    for (const match of source.matchAll(pattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
      if (!value || /^(?:data:|https?:|#|\/\/|\/)/iu.test(value)) continue;
      const offset = match[0].lastIndexOf(value);
      const start = match.index! + offset;
      refs.push({ start, end: start + value.length, value: value.startsWith(".") ? value : "./" + value });
    }
    return refs;
  }
  const module = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  function visit(node: ts.Node) {
    const literal = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(module) === "require")
        ? node.arguments[0] : ts.isNewExpression(node) && node.expression.getText(module) === "URL"
          && node.arguments?.[1]?.getText(module) === "import.meta.url" ? node.arguments[0] : undefined;
    if (literal && ts.isStringLiteralLike(literal)) {
      refs.push({ start: literal.getStart(module) + 1, end: literal.end - 1, value: literal.text });
    }
    ts.forEachChild(node, visit);
  }
  visit(module);
  return refs;
}

/** Follow only referenced project resources. Rewrite relative imports for the installed tree. */
export async function collectBusinessResources(root: string, sourceRoot: string, id: string, pluginId: string, files: Files) {
  const prefix = "plugins/" + pluginId + "/";
  const resources: Files = new Map();
  const packages = new Set<string>();
  const destination = (file: string) => file.startsWith(prefix) ? file : resourceDestination(id, file);
  const tryDestination = (file: string) => {
    try { return destination(file); }
    catch { return undefined; }
  };
  async function resolveFile(file: string): Promise<string> {
    const base = file.replace(/\.js$/u, "");
    for (const key of [file, ...[".ts", ".tsx", ".js", ".jsx", ".json", "/index.ts", "/index.tsx", "/index.js"].map(ext => base + ext)]) {
      if (key.startsWith(prefix)) {
        if (files.has(key.slice(prefix.length))) return key;
        continue;
      }
      if (!tryDestination(key)) continue;
      if (resources.has(key)) return key;
      const absolute = resolveProjectPath(sourceRoot, key, "Business resource");
      await assertNoSymbolicLinkTraversal(root, projectRelativePath(root, absolute));
      const info = await stat(absolute).catch((error: unknown) => {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
        return undefined;
      });
      if (!info?.isFile()) continue;
      const bytes = await readFile(absolute);
      resources.set(key, bytes);
      resources.set(key, await rewrite(key, bytes));
      return key;
    }
    invalid(file);
  }
  async function rewrite(file: string, bytes: Uint8Array) {
    if (!/\.(?:[cm]?[jt]sx?|css|scss|less)$/iu.test(file)) return bytes;
    const source = Buffer.from(bytes).toString("utf8");
    let text = source;
    for (const { start, end, value } of references(file, source).reverse()) {
      if (!value.startsWith(".")) {
        if (/^(?:react(?:-dom)?(?:\/|$)|@za38\.03\/agent-ui-)/u.test(value)) continue;
        const name = value.split("/").slice(0, value.startsWith("@") ? 2 : 1).join("/");
        if (!npmName.test(name)) invalid(value);
        packages.add(name);
        continue;
      }
      const [relative] = value.split(/[?#]/u);
      const target = logical.join(logical.dirname(file), relative!);
      if (!file.startsWith(prefix) && target.startsWith(prefix)) invalid(target);
      const resolved = await resolveFile(target);
      const resolvedDest = tryDestination(target) ?? logical.dirname(destination(resolved));
      const next = logical.relative(logical.dirname(destination(file)), resolvedDest);
      const replacement = (next.startsWith(".") ? next : "./" + next) + value.slice(relative!.length);
      if (replacement !== value) text = text.slice(0, start) + replacement + text.slice(end);
    }
    return text === source ? bytes : Buffer.from(text);
  }
  for (const [name, bytes] of files) files.set(name, await rewrite(prefix + name, bytes));
  const seen = new Map<string, string>();
  for (const key of resources.keys()) {
    const dest = resourceDestination(id, key);
    const prior = seen.get(dest);
    if (prior && prior !== key) invalid(`${prior}, ${key}`);
    seen.set(dest, key);
  }
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as Record<string, Record<string, unknown> | undefined>;
  const dependencies: BusinessDependency[] = [];
  for (const name of [...packages].sort()) {
    const range: unknown = manifest.dependencies?.[name] ?? manifest.optionalDependencies?.[name]
      ?? manifest.peerDependencies?.[name] ?? manifest.devDependencies?.[name];
    if (range !== undefined) {
      if (typeof range !== "string" || !validRange(range)) invalid(name);
      dependencies.push({ name, range });
      continue;
    }
    const installed = await stat(path.join(root, "node_modules", ...name.split("/"), "package.json")).then(info => info.isFile(), () => false);
    if (!installed) invalid(name);
    dependencies.push({ name, range: "*" });
  }
  return { resources, dependencies };
}

function hasCommonRange(ranges: readonly string[]): boolean {
  let alternatives = [""];
  for (const range of ranges) {
    const sets = new Range(range).set.map(set => set.map(comparator => comparator.value).filter(Boolean).join(" "));
    alternatives = alternatives.flatMap(left => sets.map(right => `${left} ${right}`.trim()))
      .filter(candidate => intersects(candidate || "*", candidate || "*"));
    if (!alternatives.length) return false;
  }
  return true;
}

/** Reuse the host manager without replacing existing direct declarations. */
export async function planBusinessDependencies(root: string, dependencies: BusinessDependency[]) {
  const rangesByName = new Map<string, Set<string>>();
  const closure = dependencies.map(({ name, range = "*" }) => {
    if (!npmName.test(name) || !range.trim() || !validRange(range)) invalid(name);
    const set = rangesByName.get(name) ?? new Set<string>();
    set.add(range);
    rangesByName.set(name, set);
    return { packages: { [name]: range } };
  });
  const inspect = () => inspectAgentUIPackages(root, closure);
  const { packages } = await inspect();
  const conflicts = resourcePackageConflicts(packages);
  if (conflicts.length) throw new Error("BUSINESS_PLUGIN_DEPENDENCY_CONFLICT", {
    cause: conflicts.map(item => item.name + "@" + item.required).join(", "),
  });
  const incompatible = [...rangesByName].flatMap(([name, ranges]) => {
    const list = [...ranges];
    return list.length > 1 && !hasCommonRange(list) ? list.map(range => `${name}@${range}`) : [];
  });
  if (incompatible.length) throw new Error("BUSINESS_PLUGIN_DEPENDENCY_CONFLICT", { cause: incompatible.join(", ") });
  const manager = await detectResourcePackageManager(root);
  const changes = packages.some(item => !item.installed || !item.declared);
  async function checkPreview() {
    if (packages.length && (manager !== await detectResourcePackageManager(root)
      || JSON.stringify((await inspect()).packages) !== JSON.stringify(packages))) throw new Error("BUSINESS_PLUGIN_LAYOUT_CHANGED");
  }
  return {
    packages, manager, changes, checkPreview,
    async apply(run?: ResourcePackageRunner) {
      if (!packages.length) return [];
      await checkPreview();
      if (changes) await ensureResourcePackages(root, closure, run);
      const after = await inspect();
      if (after.packages.some(item => !item.compatible || !item.declared)) throw new Error("BUSINESS_PLUGIN_DEPENDENCY_CONFLICT");
      return after.packages.map(item => item.name + "@" + item.installed);
    },
  };
}
