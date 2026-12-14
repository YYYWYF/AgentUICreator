import { readFile, writeFile, mkdir, rename, unlink, readdir, lstat } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { minVersion, validRange, valid, satisfies } from "semver";
import { z } from "zod";
import { initializeCompatibilityPluginSources } from "./takeover-plugin-source";
import { createDefaultAgentUIPresetRegistry, agentUIModeRegistry, initializeAgentUIProject, validateAgentUIProjectSetup, type AgentUIMode } from "../bootstrap/index.js";
import { parseAppUIModel } from "../framework/contracts/app-ui-model";
import { loadAgentUISourceRegistry } from "../source-catalog/index.js";
import { resolveAgentUISourceItems } from "./source-registry/installer";
import { installOptionalAgentUIResource } from "./install-optional-agent-ui-resource";
import { createAgentUIInitializationHost } from "./bootstrap-host";
import { detectResourcePackageManager } from "./ensure-resource-packages.js";
import { runUpdateCommand, type UpdateCommand } from "../updates/npm-artifact.js";
import { acquireOperatorLock } from "./operator-lock";
import { ownPackageIdentity, readPackageIdentity } from "../updates/package-identity.js";
import { digest, optionalText, readCompatibilityBinding, resolveCompatibilityConsumer, safeCompatibilityPath, compatibilityError } from "./compatibility-binding";

const SOURCE_ROOT = "src/agent-ui";
interface CompatibilityVersionAdvisory { name: string; version: string; required: string }

export async function planCompatibilityProject(input: { projectRoot: string; sourceRoot: string; mode: AgentUIMode }) {
  const validation = await validateAgentUIProjectSetup(input);
  if (["src", "public", "node_modules", ".agent-ui", ".git", "dist", "build"].includes((input.sourceRoot.split("/")[0] ?? "").toLowerCase())) {
    return { ...validation, valid: false, issues: [...validation.issues, { code: "AGENT_UI_COMPATIBILITY_DIRECTORY_INVALID", message: "AGENT_UI_COMPATIBILITY_DIRECTORY_INVALID" }], compatibilityPlan: undefined };
  }
  if (!validation.valid) return { ...validation, compatibilityPlan: undefined };
  if (await readCompatibilityBinding(input.projectRoot)) compatibilityError("AGENT_UI_PROJECT_ALREADY_INITIALIZED");
  const registry = await loadAgentUISourceRegistry();
  const preset = createDefaultAgentUIPresetRegistry(parseAppUIModel).getDefaultForMode(input.mode, agentUIModeRegistry);
  const items = resolveAgentUISourceItems(registry, [...preset.sourceItems ?? [], "integration/web-component-bridge"]);
  const requirements: Record<string, string> = {};
  for (const item of items) for (const [name, version] of Object.entries(item.packages ?? {})) {
    const previous = requirements[name];
    if (previous && previous !== version) {
      if (valid(previous) && satisfies(previous, version)) continue;
      if (!valid(version) || !satisfies(version, previous)) compatibilityError("AGENT_UI_COMPATIBILITY_DEPENDENCY_CONFLICT");
    }
    requirements[name] = version;
  }
  // New producer dependencies resolve independently from the legacy Host.
  const creator = await ownPackageIdentity("@za38.03/agent-ui-creator");
  const plugins = await readPackageIdentity(creator.root, "@za38.03/agent-ui-plugins");
  if (!plugins) compatibilityError("PLUGIN_SOURCE_UNAVAILABLE");
  const catalogSource = await readFile(path.join(plugins.root, "dist/catalog.json"), "utf8");
  const catalog = z.object({ plugins: z.array(z.object({ id: z.string(), takeover: z.object({ requiredDependencies: z.record(z.string(), z.string()) }).optional() })) }).parse(JSON.parse(catalogSource));
  const sourcePlugins = (preset.sourceItems ?? []).filter(id => id.startsWith("plugin/")).map(id => id.slice("plugin/".length)).sort();
  for (const id of sourcePlugins) {
    const snapshot = catalog.plugins.find(plugin => plugin.id === id)?.takeover;
    if (!snapshot) compatibilityError("PLUGIN_SOURCE_UNAVAILABLE");
    for (const [name, version] of Object.entries(snapshot.requiredDependencies)) requirements[name] ??= version;
  }
  const advisories: CompatibilityVersionAdvisory[] = [];
  for (const name of ["react", "react-dom"]) {
    const identity = await readPackageIdentity(creator.root, name);
    if (identity && !valid(requirements[name] ?? "")) requirements[name] = identity.version;
  }
  const devNames = new Set(["vite", "@vitejs/plugin-react", "@tailwindcss/vite", "tailwindcss"]);
  const dependencies = Object.fromEntries(Object.entries(requirements).filter(([name]) => !devNames.has(name)));
  const require = createRequire(import.meta.url);
  const typescript = JSON.parse(await readFile(require.resolve("typescript/package.json"), "utf8")) as { version: string };
  const devDependencies: Record<string, string> = { ...Object.fromEntries(Object.entries(requirements).filter(([name]) => devNames.has(name))), typescript: typescript.version, "@types/node": ">=20 <27" };
  for (const [name, declaration] of [["@types/react", requirements.react ?? ""], ["@types/react-dom", requirements["react-dom"] ?? ""]] as const) {
    const major = validRange(declaration) ? minVersion(declaration)?.major : undefined;
    const version = major === undefined ? (await readPackageIdentity(creator.root, name))?.version : `^${major}.0.0`;
    if (version) devDependencies[name] = version;
  }
  const manager = await detectResourcePackageManager(input.projectRoot);
  const manifest = { name: "agent-ui-frontend", private: true, type: "module", scripts: {
    dev: "node src/agent-ui/integrations/web-component-bridge/dev.mjs", typecheck: "node scripts/typecheck.mjs --noEmit", test: "node scripts/typecheck.mjs --noEmit", build: "node scripts/build.mjs",
  }, dependencies, devDependencies };
  const context = { registryHash: digest(await optionalText(path.join(input.projectRoot, ".npmrc")) ?? ""), hostPackage: await optionalText(path.join(input.projectRoot, "package.json")), hostLock: await optionalText(path.join(input.projectRoot, manager === "npm" ? "package-lock.json" : "pnpm-lock.yaml")) };
  const plan = { producerRoot: input.sourceRoot, sourceRoot: SOURCE_ROOT, mode: input.mode, manager, dependencies, devDependencies, advisories, sourcePlugins, catalogHash: digest(catalogSource) };
  return { ...validation, compatibilityPlan: { ...plan, id: digest(JSON.stringify({ projectRoot: path.resolve(input.projectRoot), plan, manifest, context })) } };
}
export type CompatibilityPlan = NonNullable<Awaited<ReturnType<typeof planCompatibilityProject>>["compatibilityPlan"]>;

async function atomicWrite(file: string, content: string | Buffer) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temp, content, { flag: "wx" }); await rename(temp, file); }
  finally { await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; }); }
}

/** Dependencies are installed only in the new producer; an interrupted attempt remains inspectable. */
export async function initializeCompatibilityProject(input: { projectRoot: string; sourceRoot: string; mode: AgentUIMode; planId?: string }, run: UpdateCommand = runUpdateCommand) {
  const validation = await planCompatibilityProject(input); const plan = validation.compatibilityPlan;
  if (!plan || plan.id !== input.planId) compatibilityError("AGENT_UI_COMPATIBILITY_PLAN_STALE");
  const release = await acquireOperatorLock(input.projectRoot);
  try {
    // Check again under the consumer lock before the first write.
    const check = await planCompatibilityProject(input);
    if (check.compatibilityPlan?.id !== plan.id) compatibilityError("AGENT_UI_COMPATIBILITY_PLAN_STALE");
    const producer = await safeCompatibilityPath(path.resolve(input.projectRoot), plan.producerRoot);
    await mkdir(path.join(producer, "src"), { recursive: true });
    await mkdir(path.join(producer, "scripts"));
    await writeFile(path.join(producer, "scripts/typecheck.mjs"), 'import {createRequire} from "node:module";import path from "node:path";import {pathToFileURL} from "node:url";const require=createRequire(import.meta.url);await import(pathToFileURL(path.join(path.dirname(require.resolve("typescript/package.json")),"lib/tsc.js")).href);\n', { flag: "wx" });
    const manifest = { name: "agent-ui-frontend", private: true, type: "module", scripts: { dev: "node src/agent-ui/integrations/web-component-bridge/dev.mjs", typecheck: "node scripts/typecheck.mjs --noEmit", test: "node scripts/typecheck.mjs --noEmit", build: "node scripts/build.mjs" }, dependencies: plan.dependencies, devDependencies: plan.devDependencies };
    await writeFile(path.join(producer, "package.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
    if (plan.manager === "pnpm") await writeFile(path.join(producer, "pnpm-workspace.yaml"), "packages:\n  - '.'\n", { flag: "wx" });
    if (plan.manager === "yarn") await writeFile(path.join(producer, "yarn.lock"), "", { flag: "wx" });
    await writeFile(path.join(producer, ".nvmrc"), "22\n", { flag: "wx" });
    // Reuse registry credentials without persisting them into the producer.
    const npmrc = await optionalText(path.join(input.projectRoot, ".npmrc"));
    try { await run(producer, plan.manager, ["install", ...(npmrc !== undefined ? plan.manager === "pnpm" ? [`--config.userconfig=${path.join(input.projectRoot, ".npmrc")}`] : ["--userconfig", path.join(input.projectRoot, ".npmrc")] : [])]); }
    catch { compatibilityError("AGENT_UI_COMPATIBILITY_INSTALL_FAILED"); }
    await writeFile(path.join(producer, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "react-jsx", strict: true, skipLibCheck: true, noEmit: true, resolveJsonModule: true, esModuleInterop: true, types: ["node"] }, include: ["src"] }, null, 2));
    await writeFile(path.join(producer, "index.html"), '<html><head><meta charset="utf-8"><style>body{margin:0}#root{height:100dvh}</style></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>');
    await writeFile(path.join(producer, "src/main.tsx"), 'import {createRoot} from "react-dom/client";\nimport {Agent} from "./agent-ui";\ncreateRoot(document.getElementById("root")!).render(<Agent />);\n');
    await writeFile(path.join(producer, "vite.config.ts"), 'import {defineConfig} from "vite";import react from "@vitejs/plugin-react";import tailwindcss from "@tailwindcss/vite";export default defineConfig({plugins:[react(),tailwindcss()],...(process.platform === "darwin" && process.versions.node.startsWith("20.") && Number(process.versions.node.split(".")[1]) < 12?{server:{watch:{usePolling:true}}}:{})});\n');
    await writeFile(path.join(producer, "scripts/build.mjs"), "import {spawnSync} from \"node:child_process\";\nimport {createRequire} from \"node:module\";\nimport {fileURLToPath} from \"node:url\";\nimport path from \"node:path\";\nimport {build} from \"vite\";\nimport {publishHost,sourceDigest} from \"../src/agent-ui/integrations/web-component-bridge/publish-host.mjs\";\nconst root=fileURLToPath(new URL(\"../\",import.meta.url));\nconst require=createRequire(import.meta.url);\nconst before=await sourceDigest(root);\nconst result=spawnSync(process.execPath,[path.join(path.dirname(require.resolve(\"typescript/package.json\")),\"lib/tsc.js\"),\"--noEmit\"],{cwd:root,stdio:\"inherit\"});\nif(result.error)throw result.error;\nif(result.status!==0)process.exit(result.status??1);\nawait build({root,configFile:path.join(root,\"src/agent-ui/integrations/web-component-bridge/vite.config.ts\")});\nconst published=await publishHost(root,before);\nif(published.status===\"stale\")throw new Error(\"AGENT_UI_COMPATIBILITY_BUILD_STALE\");\n", { flag: "wx" });
    await initializeAgentUIProject({ projectRoot: producer, mode: plan.mode, sourceRoot: SOURCE_ROOT }, createAgentUIInitializationHost());
    await installOptionalAgentUIResource(producer, "integration/web-component-bridge");
    // The initialization confirmation includes these exact Plugins and their
    // complete source recipes. Reuse the existing per-Plugin transaction.
    await initializeCompatibilityPluginSources(producer, plan.sourcePlugins);
    // Commit reciprocal development-only links after successful initialization.
    await atomicWrite(path.join(input.projectRoot, ".agent-ui/producer.json"), JSON.stringify({ schemaVersion: 1, producerRoot: plan.producerRoot }, null, 2));
    await atomicWrite(path.join(producer, ".agent-ui/consumer.json"), JSON.stringify({ schemaVersion: 1, hostRelativePath: path.relative(producer, input.projectRoot).split(path.sep).join("/") }, null, 2));
    return { projectRoot: producer, producerRoot: plan.producerRoot };
  } finally { await release(); }
}

async function sourceDigest(root: string): Promise<string> {
  const entries: [string, string][] = [];
  async function walk(relative: string) {
    const absolute = path.join(root, relative);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) compatibilityError("AGENT_UI_COMPATIBILITY_PATH_INVALID");
    if (info.isDirectory()) { for (const name of (await readdir(absolute)).sort()) await walk(path.posix.join(relative, name)); }
    else if (info.isFile()) entries.push([relative, digest(await readFile(absolute))]);
  }
  await walk("src");
  for (const name of ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "npm-shrinkwrap.json", "tsconfig.json", "vite.config.ts", "scripts/build.mjs", ...(await readdir(root)).filter(name => /^\.env(?:\.|$)/.test(name)).sort()]) {
    const source = await readFile(path.join(root, name)).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; }); if (source !== undefined) entries.push([name, digest(source)]);
  }
  return digest(JSON.stringify(entries));
}

export async function buildCompatibilityProject(projectRoot: string, run: UpdateCommand = runUpdateCommand) {
  const binding = await resolveCompatibilityConsumer(projectRoot);
  if (!binding) compatibilityError("AGENT_UI_COMPATIBILITY_BINDING_INVALID");
  const release = await acquireOperatorLock(binding.hostRoot);
  try {
    const before = await sourceDigest(projectRoot);
    const manager = await detectResourcePackageManager(projectRoot);
    await run(projectRoot, manager, ["run", "build"]);
    if (await sourceDigest(projectRoot) !== before) compatibilityError("AGENT_UI_COMPATIBILITY_BUILD_STALE");
    const output = await safeCompatibilityPath(projectRoot, "dist/agent-ui-web-component/agent-ui.js");
    const bytes = await readFile(output);
    if (!bytes.length) compatibilityError("AGENT_UI_COMPATIBILITY_BUILD_EMPTY");
    const target = await safeCompatibilityPath(binding.hostRoot, "public/agent-ui.js");
    const latestBinding = await readCompatibilityBinding(binding.hostRoot);
    const existing = await optionalText(target);
    if (latestBinding?.publishedHash === digest(bytes) && existing !== undefined && digest(existing) === digest(bytes)) return { status: "passed", bundleHash: digest(bytes), target: "public/agent-ui.js" };
    if (existing !== undefined && digest(existing) !== binding.publishedHash) compatibilityError("AGENT_UI_COMPATIBILITY_ASSET_CONFLICT");
    await atomicWrite(target, bytes);
    await atomicWrite(path.join(binding.hostRoot, ".agent-ui/producer.json"), JSON.stringify({ schemaVersion: 1, producerRoot: binding.producerRoot, publishedHash: digest(bytes) }, null, 2));
    await atomicWrite(path.join(projectRoot, ".agent-ui/published-build.json"), JSON.stringify({ sourceDigest: before, bundleHash: digest(bytes) }, null, 2));
    return { status: "passed", bundleHash: digest(bytes), target: "public/agent-ui.js" };
  } finally { await release(); }
}

export async function compatibilityArtifactReady(hostRoot: string) {
  const binding = await readCompatibilityBinding(hostRoot);
  if (!binding) return undefined;
  const record = await optionalText(path.join(binding.projectRoot, ".agent-ui/published-build.json"));
  const asset = await optionalText(await safeCompatibilityPath(binding.hostRoot, "public/agent-ui.js"));
  if (!record || !asset || digest(asset) !== binding.publishedHash) return false;
  const parsed = JSON.parse(record) as { sourceDigest?: string; bundleHash?: string };
  return parsed.bundleHash === binding.publishedHash && parsed.sourceDigest === await sourceDigest(binding.projectRoot);
}
