import { readdir, readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript-ui-audit";

const defaultPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skippedTopLevelDirs = new Set(["sources", "resources"]);
const checkedExtensions = [".js", ".mjs", ".cjs", ".d.ts", ".d.mts", ".d.cts"];

export function packageNameFromSpecifier(specifier) {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("#")) return null;
  if (specifier.startsWith("node:") || isBuiltin(specifier)) return null;
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return specifier.split("/")[0] ?? null;
}

export function collectExternalSpecifiers(filename, source) {
  const isDeclaration = /\.d\.[cm]?ts$/u.test(filename);
  const scriptKind = isDeclaration ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind);
  const specifiers = new Set();

  function record(literal) {
    if (literal && ts.isStringLiteralLike(literal)) {
      specifiers.add(literal.text);
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      record(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node)) {
      record(node.expression);
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) {
        record(node.argument.literal);
      }
    } else if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequireCall = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDynamicImport || isRequireCall) && node.arguments.length > 0) {
        record(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(ast);
  return [...specifiers];
}

function isCheckedFile(name) {
  return checkedExtensions.some(ext => name.endsWith(ext));
}

async function collectDistFiles(distRoot, current = distRoot) {
  const entries = await readdir(current, { withFileTypes: true });
  const files = await Promise.all(entries.map(async entry => {
    if (current === distRoot && entry.isDirectory() && skippedTopLevelDirs.has(entry.name)) {
      return [];
    }
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) return collectDistFiles(distRoot, fullPath);
    return entry.isFile() && isCheckedFile(entry.name) ? [fullPath] : [];
  }));
  return files.flat();
}

export async function checkRuntimeDependencies(packageRoot = defaultPackageRoot) {
  const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
  const distRoot = path.join(packageRoot, "dist");
  const declared = new Set([
    manifest.name,
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);

  let files;
  try {
    files = await collectDistFiles(distRoot);
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error(`${manifest.name} runtime dependency check: dist is missing; build the package first.`);
    }
    throw error;
  }

  if (files.length === 0) {
    throw new Error(`${manifest.name} runtime dependency check: no emitted JS or declaration files found in dist.`);
  }

  const violations = [];
  for (const filePath of files.sort()) {
    const source = await readFile(filePath, "utf8");
    const relative = path.relative(packageRoot, filePath).replaceAll("\\", "/");
    for (const specifier of collectExternalSpecifiers(filePath, source)) {
      const pkgName = packageNameFromSpecifier(specifier);
      if (!pkgName || declared.has(pkgName)) continue;
      violations.push(`${relative} imports undeclared dependency "${pkgName}" (via "${specifier}")`);
    }
  }

  return { packageName: manifest.name, checkedFiles: files.length, violations };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await checkRuntimeDependencies();
  if (result.violations.length > 0) {
    console.error([
      `${result.packageName} runtime/declaration dependency boundary failed (pnpm strict isolation):`,
      ...result.violations,
    ].join("\n"));
    process.exit(1);
  }
  console.log(`${result.packageName} runtime/declaration dependency boundary: OK (${result.checkedFiles} files)`);
}
