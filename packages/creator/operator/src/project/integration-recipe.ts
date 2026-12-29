import ts from "typescript-ui-audit";
import { intersects, minVersion, validRange } from "semver";
import { resolveHostReactPackage } from "./host-react";
import { resolveCompatibilityConsumer, readCompatibilityBinding } from "./compatibility-binding";
import { compatibilityArtifactReady } from "./compatibility-project";
import { assertCreatorCommitAllowed } from "./creator-cancel-marker";
import { createHash } from "node:crypto";
import { readFile, readdir, realpath, mkdir, writeFile, rename, unlink, lstat, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { resolveOfficialResource } from "../source-catalog/index.js";
import { acquireOperatorLock } from "./operator-lock";

export const integrationOptionsSchema = z.strictObject({
  targetFile: z.string().min(1).max(200).optional(),
  moduleSpecifier: z.string().min(1).max(200).default("/agent-ui.js"),
  endpoint: z.string().min(1).max(200).default("/agent"),
  locale: z.enum(["en-US", "zh-CN"]).optional(),
  theme: z.enum(["light", "dark", "violet"]).optional(),
});
export type IntegrationOptions = z.input<typeof integrationOptionsSchema>;
export const integrationEditSchema = z.strictObject({
  file: z.string(), operation: z.enum(["add_import", "create_file", "mount_component"]),
  before: z.string().nullable(), after: z.string(),
});
export const integrationRecipeSchema = z.strictObject({
  id: z.string(), projectId: z.string(), resourceId: z.literal("web-component-bridge"),
  host: z.strictObject({ framework: z.enum(["react", "vue", "html", "legacy"]), frameworkVersion: z.string().optional(), toolchain: z.enum(["vite", "vue-cli", "other"]) }),
  detectedFiles: z.strictObject({ packageJson: z.string().optional(), entryFile: z.string().optional(), targetFile: z.string() }),
  integration: z.strictObject({ mode: z.literal("web-component"), moduleSpecifier: z.string() }),
  options: integrationOptionsSchema, edits: z.array(integrationEditSchema), verification: z.array(z.string()), warnings: z.array(z.string()),
  manualPrerequisites: z.array(z.strictObject({
    id: z.literal("compiled-bridge"), kind: z.literal("compiled-asset"), target: z.literal("public/agent-ui.js"),
    status: z.enum(["missing", "ready"]), hostPreparable: z.literal(true),
  })).optional(),
});
export type IntegrationRecipe = z.infer<typeof integrationRecipeSchema>;
const literal = (value: unknown) => value === undefined ? "undefined" : JSON.stringify(value).replace(/</gu, "\\u003c");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function fail(code: string): never { throw Object.assign(new Error(code), { code }); }
async function safePath(root: string, file: string) {
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/u).some(part => part === ".." || part === "." || !part) || file.startsWith(".agent-ui/")) fail("INTEGRATION_PATH_INVALID");
  const absolute = path.join(root, file);
  for (let current = absolute; current !== root; current = path.dirname(current)) {
    try { if ((await lstat(current)).isSymbolicLink()) fail("INTEGRATION_SYMLINK_UNSUPPORTED"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return absolute;
}
async function read(root: string, file: string) {
  try { const value = await readFile(await safePath(root, file), "utf8"); if (value.length > 24_000) fail("INTEGRATION_FILE_TOO_LARGE"); return value; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function readHostIdentity(projectRoot: string) {
  const root = await realpath(projectRoot);
  const source = await read(root, "package.json");
  const manifest = source === null ? {} : JSON.parse(source);
  const deps = { ...manifest.dependencies, ...manifest.devDependencies } as Record<string, string>;
  const otherFramework = deps.nuxt || deps["nuxt-edge"] ? "nuxt" : deps.vue ? "vue" : source === null ? "html" : undefined;
  const reactVersion = otherFramework ? undefined
    : (await resolveHostReactPackage(root, "react"))?.version ?? deps.react;
  const range = reactVersion && validRange(reactVersion);
  const nativeReact = Boolean(range && (minVersion(range)?.major ?? 0) >= 18);
  // A declaration spanning both integration paths cannot decide setup.
  const knownReact = nativeReact || (range && !intersects(range, ">=18"));
  const framework = otherFramework ?? (knownReact ? "react" : "legacy");
  const frameworkVersion = deps.vue ?? (knownReact ? reactVersion : undefined);
  // Detecting React must not detach a previously initialized bridge project.
  const useNative = nativeReact && !(await readCompatibilityBinding(root));
  const identity = { framework, ...(frameworkVersion ? { frameworkVersion } : {}), ...(source !== null ? { packageJson: "package.json" } : {}),
    recommendedResource: useNative ? "canonical-react" : framework === "nuxt" ? "unsupported" : "web-component-bridge" };
  return { root, deps, identity };
}

export async function inspectWorkspaceHost(projectRoot: string) {
  return (await readHostIdentity(projectRoot)).identity;
}

export async function inspectIntegrationHost(projectRoot: string) {
  const { root, deps, identity } = await readHostIdentity(projectRoot);
  const { framework } = identity;
  const configFiles = await readdir(root);
  const toolchain = deps.vite || deps["@vitejs/plugin-vue"] || configFiles.some(file => /^vite.config\.[cm]?[jt]s$/u.test(file)) ? "vite" : deps["@vue/cli-service"] || configFiles.some(file => /^vue.config\.[cm]?[jt]s$/u.test(file)) ? "vue-cli" : "other";
  const entries = [];
  for (const file of ["src/main.ts", "src/main.js"]) if (await read(root, file) !== null) entries.push(file);
  const candidates: string[] = [];
  if (framework === "vue") {
    if (await read(root, "src/App.vue") !== null) candidates.push("src/App.vue");
    for (const directory of ["src/views", "src/pages"]) {
      await safePath(root, directory);
      try { for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) if (entry.isFile() && entry.name.endsWith(".vue")) candidates.push(`${directory}/${entry.name}`); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  } else if (framework === "react") {
    for (const file of ["src/App.tsx", "src/App.jsx", "src/App.js"]) if (await read(root, file) !== null) candidates.push(file);
  } else if (await read(root, "index.html") !== null) candidates.push("index.html");
  return { ...identity, toolchain, ...(entries.length === 1 ? { entryFile: entries[0] } : {}), candidates: candidates.sort(), targetRequired: true };
}

/** Browser-owned module loading: public URLs never enter the Host bundler module graph. */
function loadPublicModule(specifier: string): string {
  return `if (!customElements.get('agent-ui')) {
      await new Promise((resolve, reject) => {
        const moduleUrl = new URL(${literal(specifier)}, window.location.href);
        if (agentUIModuleLoadFailures) moduleUrl.searchParams.set('__agent_ui_retry', String(agentUIModuleLoadFailures));
        const script = document.createElement('script');
        script.type = 'module';
        script.src = moduleUrl.href;
        const cleanup = () => { script.onload = null; script.onerror = null; script.remove(); };
        script.onload = () => {
          cleanup();
          if (customElements.get('agent-ui')) resolve();
          else { agentUIModuleLoadFailures++; reject(new Error('AGENT_UI_MODULE_REGISTRATION_MISSING')); }
        };
        script.onerror = () => { cleanup(); agentUIModuleLoadFailures++; reject(new Error('AGENT_UI_MODULE_LOAD_ERROR')); };
        document.head.append(script);
      });
    }`;
}

// Templates are Host-owned. The wrapper creates the Custom Element directly so
// Vue's compiler never needs an isCustomElement or React/TSX configuration.
function vueWrapper(options: z.output<typeof integrationOptionsSchema>, major: 2 | 3) {
  const config = literal({ endpoint: options.endpoint, locale: options.locale, theme: options.theme });
  const publicModule = options.moduleSpecifier.startsWith("/");
  const registration = publicModule ? "let agentUIModuleLoadFailures = 0;" : `import ${literal(options.moduleSpecifier)};`;
  const loadModule = publicModule ? `try { ${loadPublicModule(options.moduleSpecifier)} }\n    catch (error) { if (!this._agentDisposed) this.$emit('agent-error', { code: 'AGENT_UI_MODULE_LOAD_ERROR', error }); return; }\n    if (this._agentDisposed) return;` : "";
  const props = `props: { endpoint: { type: String, default: ${literal(options.endpoint)} }, locale: { type: String, default: ${literal(options.locale)} }, theme: { type: String, default: ${literal(options.theme)} }, threadId: String },`;
  return `<template><div ref="container"></div></template>\n<script>\n${registration}\nexport default {\n  name: 'AgentUIBridge',\n  ${props}\n  ${major === 3 ? "emits: ['agent-ready', 'thread-change', 'theme-change', 'agent-error']," : ""}\n  async mounted() {\n    ${loadModule}\n    const element = document.createElement('agent-ui');\n    this._agentElement = element;\n    element.config = { ...${config}, endpoint: this.endpoint, locale: this.locale, theme: this.theme, threadId: this.threadId };\n    this._agentListeners = ['agent-ready', 'thread-change', 'theme-change', 'agent-error'].map(name => {\n      const listener = event => this.$emit(name, event.detail);\n      element.addEventListener(name, listener);\n      return [name, listener];\n    });\n    this.$refs.container.append(element);\n  },\n  watch: {\n    endpoint: 'updateAgentConfig', locale: 'updateAgentConfig', theme: 'updateAgentConfig', threadId: 'updateAgentConfig',\n  },\n  methods: {\n    updateAgentConfig() { if (this._agentElement) this._agentElement.config = { endpoint: this.endpoint, locale: this.locale, theme: this.theme, threadId: this.threadId }; },\n    disposeAgentElement() {\n      this._agentDisposed = true;\n      if (!this._agentElement) return;\n      for (const [name, listener] of this._agentListeners) this._agentElement.removeEventListener(name, listener);\n      this._agentElement.remove();\n      this._agentElement = undefined;\n    },\n  },\n  ${major === 3 ? "beforeUnmount" : "beforeDestroy"}() { this.disposeAgentElement(); },\n};\n</script>\n`;
}
function reactWrapper(options: z.output<typeof integrationOptionsSchema>) {
  const config = literal({ endpoint: options.endpoint, locale: options.locale, theme: options.theme });
  return `import React from 'react';
let agentUIModuleLoadFailures = 0;
export default class AgentUIBridge extends React.Component {
  constructor(props) { super(props); this.element = undefined; this.disposed = false; this.listeners = []; }
  async componentDidMount() {
    try { ${loadPublicModule(options.moduleSpecifier)} }
    catch (error) { if (!this.disposed && this.props.onError) this.props.onError({ code: 'AGENT_UI_MODULE_LOAD_ERROR', error }); return; }
    if (this.disposed) return;
    const element = document.createElement('agent-ui');
    this.element = element;
    this.updateConfig();
    this.listeners = [['agent-ready', 'onReady'], ['thread-change', 'onThreadChange'], ['theme-change', 'onThemeChange'], ['agent-error', 'onError']].map(([name, prop]) => {
      const listener = event => { if (this.props[prop]) this.props[prop](event.detail); };
      element.addEventListener(name, listener);
      return [name, listener];
    });
    this.container.appendChild(element);
  }
  componentDidUpdate(previous) { if (previous.config !== this.props.config || previous.endpoint !== this.props.endpoint || previous.locale !== this.props.locale || previous.theme !== this.props.theme || previous.threadId !== this.props.threadId) this.updateConfig(); }
  updateConfig() { if (this.element) this.element.config = { ...${config}, ...this.props.config, ...(this.props.endpoint === undefined ? {} : { endpoint: this.props.endpoint }), ...(this.props.locale === undefined ? {} : { locale: this.props.locale }), ...(this.props.theme === undefined ? {} : { theme: this.props.theme }), ...(this.props.threadId === undefined ? {} : { threadId: this.props.threadId }) }; }
  componentWillUnmount() { this.disposed = true; if (!this.element) return; for (const [name, listener] of this.listeners) this.element.removeEventListener(name, listener); this.element.remove(); this.element = undefined; }
  render() { return React.createElement('div', { ref: element => { this.container = element; } }); }
}
`;
}
function mountReact(before: string, target: string) {
  if (before.includes('AgentUIBridge')) fail("INTEGRATION_FILE_CONFLICT");
  const file = ts.createSourceFile(target, before, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let component: ts.Node | undefined = file.statements.find(node =>
    (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
    node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword));
  const assignment = file.statements.find(ts.isExportAssignment);
  if (!component && assignment) {
    if (ts.isIdentifier(assignment.expression)) {
      const name = assignment.expression.text;
      component = file.statements.find(node =>
        (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name);
      if (!component) {
        for (const node of file.statements) {
          if (!ts.isVariableStatement(node)) continue;
          component = node.declarationList.declarations.find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name)?.initializer;
          if (component) break;
        }
      }
    } else if (ts.isArrowFunction(assignment.expression) || ts.isFunctionExpression(assignment.expression)) component = assignment.expression;
  }
  if (!component) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  if (ts.isClassDeclaration(component)) component = component.members.find(node => ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'render');
  if (!component) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  let root: ts.JsxElement | ts.JsxFragment | undefined;
  const visit = (node: ts.Node): void => {
    if (!root && (ts.isJsxElement(node) || ts.isJsxFragment(node))) { root = node; return; }
    ts.forEachChild(node, visit);
  };
  visit(component);
  if (!root) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  const closing = ts.isJsxElement(root) ? root.closingElement.getStart(file) : root.closingFragment.getStart(file);
  const specifier = path.posix.relative(path.posix.dirname(target), "src/components/AgentUIBridge.jsx");
  return `import AgentUIBridge from ${JSON.stringify(specifier.startsWith('.') ? specifier : `./${specifier}`)};\n` + before.slice(0, closing) + '<AgentUIBridge />' + before.slice(closing);
}

function mountVue(before: string, target: string, major: 2 | 3) {
  if ((before.match(/<template(?:\s[^>]*)?>/gu) ?? []).length !== 1 || !before.includes("</template>")) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  const specifier = path.posix.relative(path.posix.dirname(target), "src/components/AgentUIBridge.vue");
  const statement = `import AgentUIBridge from ${JSON.stringify(specifier.startsWith(".") ? specifier : `./${specifier}`)};\n`;
  if (before.includes("<AgentUIBridge />") && before.includes(statement.trim())) return before;
  if (before.includes("AgentUIBridge")) fail("INTEGRATION_FILE_CONFLICT");
  let after = before;
  if (/<script\s[^>]*\bsetup\b[^>]*>/u.test(after)) after = after.replace(/(<script\s[^>]*\bsetup\b[^>]*>)/u, (_match, tag: string) => `${tag}\n${statement}`);
  else if (/<script(?:\s[^>]*)?>/u.test(after) && /export default\s*\{/u.test(after) && !/\bcomponents\s*:/u.test(after)) {
    after = after.replace(/(<script(?:\s[^>]*)?>)/u, (_match, tag: string) => `${tag}\n${statement}`).replace(/export default\s*\{/u, "export default {\n  components: { AgentUIBridge },");
  } else if (!after.includes("<script")) after += major === 3 ? `\n<script setup>\n${statement}</script>\n` : `\n<script>\n${statement}export default { components: { AgentUIBridge } };\n</script>\n`;
  else fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  // Preserve the existing root, including Vue 2's single-root requirement.
  if (!/<\/[A-Za-z][\w-]*>\s*<\/template>/u.test(after)) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
  return after.replace(/(<\/[A-Za-z][\w-]*>\s*<\/template>)/u, "  <AgentUIBridge />\n$1");
}

async function integrationRoot(projectRoot: string) {
  return (await resolveCompatibilityConsumer(projectRoot))?.hostRoot ?? await realpath(projectRoot);
}
async function integrationCommitAllowed(root: string, marker?: string) {
  await assertCreatorCommitAllowed(root, marker);
  const binding = await readCompatibilityBinding(root);
  if (binding) await assertCreatorCommitAllowed(binding.projectRoot, marker);
}

export async function planIntegrationRecipe(projectRoot: string, input: IntegrationOptions = {}, originals?: Map<string, string | null>) {
  const root = await integrationRoot(projectRoot);
  const options = integrationOptionsSchema.parse(input);
  // Resolve the same official resource used by /install; never add a Vue installer.
  resolveOfficialResource("web-component-bridge");
  const host = await inspectIntegrationHost(root);
  if (host.recommendedResource === "canonical-react" || host.framework === "nuxt") return { status: host.framework === "react" ? "canonical-react" : "unsupported", host } as const;
  if (!["vue", "react"].includes(host.framework) && host.toolchain !== "vite" && !input.moduleSpecifier) return { status: "module-required", host } as const;
  if (await compatibilityArtifactReady(root) === false) return { status: "module-required", host } as const;
  if (!options.targetFile) return { status: "target-required", host } as const;
  if (!host.candidates.includes(options.targetFile)) fail("INTEGRATION_TARGET_NOT_DISCOVERED");
  if (!/^(?:\.{1,2}\/[^\s'"<>]+\.m?js|\/[^\s'"<>]+\.m?js)$/u.test(options.moduleSpecifier)) fail("INTEGRATION_MODULE_INVALID");
  // Planning is read-only: confirm the Host distribution before offering apply.
  if (host.framework === "vue" && options.moduleSpecifier === "/agent-ui.js" &&
      !await existingAsset(root, "public/agent-ui.js")) {
    return { status: "module-required", host } as const;
  }
  const edits: IntegrationRecipe["edits"] = [];
  const add = async (file: string, operation: IntegrationRecipe["edits"][number]["operation"], render: (before: string | null) => string) => {
    await safePath(root, file);
    const before = originals?.has(file) ? originals.get(file)! : await read(root, file);
    edits.push({ file, operation, before, after: render(before) });
  };
  if (host.framework === "vue") {
    // Version declarations are facts; ambiguous ranges require explicit resolution.
    const version = host.frameworkVersion ?? "";
    const major = /^[~^]?3(?:\.|$)/u.test(version) ? 3 : /^[~^]?2(?:\.|$)/u.test(version) ? 2 : fail("INTEGRATION_VUE_VERSION_UNSUPPORTED");
    await add("src/components/AgentUIBridge.vue", "create_file", before => {
      const template = vueWrapper(options, major);
      if (before !== null && before !== template) fail("INTEGRATION_FILE_CONFLICT");
      return template;
    });
    await add(options.targetFile, "mount_component", before => mountVue(before ?? fail("INTEGRATION_TARGET_MISSING"), options.targetFile!, major));
  } else if (host.framework === "react") {
    await add("src/components/AgentUIBridge.jsx", "create_file", before => {
      const template = reactWrapper(options);
      if (before !== null && before !== template) fail("INTEGRATION_FILE_CONFLICT");
      return template;
    });
    await add("src/components/AgentUIBridge.d.ts", "create_file", before => {
      const template = "import { Component } from 'react';\nexport interface AgentUIBridgeProps { config?: object; endpoint?: string; locale?: string; theme?: string; threadId?: string; onReady?: (detail: unknown) => void; onThreadChange?: (detail: unknown) => void; onThemeChange?: (detail: unknown) => void; onError?: (detail: unknown) => void; }\nexport default class AgentUIBridge extends Component<AgentUIBridgeProps> {}\n";
      if (before !== null && before !== template) fail("INTEGRATION_FILE_CONFLICT");
      return template;
    });
    await add(options.targetFile, "mount_component", before => mountReact(before ?? fail("INTEGRATION_TARGET_MISSING"), options.targetFile!));
  } else {
    const moduleFile = "agent-ui-integration.js";
    await add(moduleFile, "create_file", before => {
      const template = `${options.moduleSpecifier.startsWith("/") ? `let agentUIModuleLoadFailures = 0;\n${loadPublicModule(options.moduleSpecifier)}` : `import ${literal(options.moduleSpecifier)};`}\nconst element = document.createElement('agent-ui');\nelement.config = ${literal({ endpoint: options.endpoint, locale: options.locale, theme: options.theme })};\ndocument.getElementById('agent-ui-mount').append(element);\n`;
      if (before !== null && before !== template) fail("INTEGRATION_FILE_CONFLICT");
      return template;
    });
    await add(options.targetFile, "mount_component", before => {
      if (!before || !before.includes("</body>")) fail("INTEGRATION_TARGET_FORMAT_UNSUPPORTED");
      const snippet = '<div id="agent-ui-mount"></div>\n<script type="module" src="./agent-ui-integration.js"></script>\n';
      return before.includes(snippet) ? before : before.replace("</body>", `${snippet}</body>`);
    });
  }
  const recipe = { projectId: hash(root), resourceId: "web-component-bridge" as const,
    host: { framework: host.framework as "react" | "vue" | "html" | "legacy", ...(host.frameworkVersion ? { frameworkVersion: host.frameworkVersion } : {}), toolchain: host.toolchain as "vite" | "vue-cli" | "other" },
    detectedFiles: { ...(host.packageJson ? { packageJson: host.packageJson } : {}), ...(host.entryFile ? { entryFile: host.entryFile } : {}), targetFile: options.targetFile },
    integration: { mode: "web-component" as const, moduleSpecifier: options.moduleSpecifier }, options, edits,
    verification: ["expected-edits", "module-resolvable", "consumer-boundary"],
    warnings: ["COMPILED_BRIDGE_REQUIRED", "STATIC_VERIFICATION_ONLY"],
    manualPrerequisites: host.framework === "vue" && options.moduleSpecifier === "/agent-ui.js" ? [{
      id: "compiled-bridge" as const, kind: "compiled-asset" as const, target: "public/agent-ui.js" as const,
      status: await existingAsset(root, "public/agent-ui.js") ? "ready" as const : "missing" as const, hostPreparable: true as const,
    }] : [],
  };
  if (Buffer.byteLength(JSON.stringify(recipe), "utf8") > 40_000) fail("INTEGRATION_RECIPE_TOO_LARGE");
  return { status: "planned", host, integrationRecipe: { id: hash(JSON.stringify(recipe)), ...recipe } } as const;
}
async function validateRecipe(root: string, input: IntegrationRecipe) {
  const recipe = integrationRecipeSchema.parse(input);
  const regenerated = await planIntegrationRecipe(root, recipe.options, new Map(recipe.edits.map(edit => [edit.file, edit.before])));
  if (regenerated.status !== "planned") fail("INTEGRATION_RECIPE_INVALID");
  // Prerequisite status is a planning snapshot. Keep the original recipe valid
  // after preparation/manual edits, without trusting that snapshot for readiness.
  const { id: _id, manualPrerequisites, ...body } = regenerated.integrationRecipe;
  const canonical = recipe.manualPrerequisites === undefined ? body : { ...body,
    manualPrerequisites: manualPrerequisites.map(item => ({ ...item,
      status: recipe.manualPrerequisites?.find(original => original.id === item.id)?.status ?? item.status,
    })),
  };
  if (JSON.stringify({ id: hash(JSON.stringify(canonical)), ...canonical }) !== JSON.stringify(recipe)) fail("INTEGRATION_RECIPE_INVALID");
  return recipe;
}
async function existingAsset(root: string, file: string) {
  try { const info = await stat(await safePath(root, file)); return info.isFile() && info.size > 0; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function prepareIntegrationAsset(root: string, recipe: IntegrationRecipe, cancelMarker?: string) {
  if (recipe.host.framework !== "vue" || recipe.integration.moduleSpecifier !== "/agent-ui.js") fail("INTEGRATION_ASSET_NOT_PREPARABLE");
  const target = "public/agent-ui.js";
  const ready = await compatibilityArtifactReady(root);
  if (ready === false) fail("INTEGRATION_COMPILED_MODULE_REQUIRED");
  if (await existingAsset(root, target)) return false;
  fail("INTEGRATION_COMPILED_MODULE_REQUIRED");
}
export async function prepareIntegrationRecipeAsset(projectRoot: string, input: IntegrationRecipe, locked = false, cancelMarker?: string) {
  const root = await integrationRoot(projectRoot);
  const release = locked ? undefined : await acquireOperatorLock(root);
  try {
    const recipe = await validateRecipe(root, input);
    const created = await prepareIntegrationAsset(root, recipe, cancelMarker);
    return { status: "ready" as const, recipeId: recipe.id, target: "public/agent-ui.js" as const,
      changedPaths: created ? ["public/agent-ui.js"] : [] };
  } finally { await release?.(); }
}
async function moduleResolvable(root: string, recipe: IntegrationRecipe) {
  const specifier = recipe.integration.moduleSpecifier;
  const moduleFile = recipe.edits.find(edit => edit.operation === "create_file")!.file;
  const file = specifier.startsWith("/") ? `${recipe.host.toolchain === "vite" || ["vue", "react"].includes(recipe.host.framework) ? "public" : ""}${specifier}`.replace(/^\//u, "") : path.posix.normalize(path.posix.join(path.posix.dirname(moduleFile), specifier));
  try { return (await stat(await safePath(root, file))).isFile(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
export async function verifyIntegrationRecipe(projectRoot: string, input: IntegrationRecipe) {
  const root = await integrationRoot(projectRoot);
  const recipe = await validateRecipe(root, input);
  const checks = [];
  for (const edit of recipe.edits) checks.push({ id: `file:${edit.file}`, passed: await read(root, edit.file) === edit.after });
  checks.push({ id: "module-resolvable", passed: await moduleResolvable(root, recipe) });
  const manifest = JSON.parse(await read(root, "package.json") ?? "{}");
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  checks.push({ id: "consumer-boundary", passed: !deps["@assistant-ui/vue"] && (recipe.host.framework === "react" || !deps["@vitejs/plugin-react"]) });
  return { status: checks.every(check => check.passed) ? "passed" : "failed", recipeId: recipe.id, checks, changedPaths: [] as string[] };
}
export async function applyIntegrationRecipe(projectRoot: string, input: IntegrationRecipe, locked = false, cancelMarker?: string) {
  const root = await integrationRoot(projectRoot);
  const release = locked ? undefined : await acquireOperatorLock(root);
  try {
    const recipe = await validateRecipe(root, input);
    const pending: IntegrationRecipe["edits"] = [];
    for (const edit of recipe.edits) {
      const current = await read(root, edit.file);
      if (current === edit.after) continue;
      if (current !== edit.before) fail("INTEGRATION_FILE_CONFLICT");
      pending.push(edit);
    }
    const manifest = JSON.parse(await read(root, "package.json") ?? "{}");
    const dependencies = { ...manifest.dependencies, ...manifest.devDependencies };
    if (dependencies["@assistant-ui/vue"] || (recipe.host.framework !== "react" && dependencies["@vitejs/plugin-react"])) fail("INTEGRATION_CONSUMER_BOUNDARY_CONFLICT");
    if (!await moduleResolvable(root, recipe)) fail("INTEGRATION_COMPILED_MODULE_REQUIRED");
    await integrationCommitAllowed(root, cancelMarker);
    const committed: IntegrationRecipe["edits"] = [];
    let assetCreated = false;
    const assetFile = await safePath(root, "public/agent-ui.js");
    try {
      for (const edit of pending) {
        await integrationCommitAllowed(root, cancelMarker);
        const file = await safePath(root, edit.file);
        if (await read(root, edit.file) !== edit.before) fail("INTEGRATION_FILE_CONFLICT");
        await mkdir(path.dirname(file), { recursive: true });
        const staging = `${file}.agent-ui-${recipe.id}.tmp`;
        await writeFile(staging, edit.after, { flag: "wx" });
        try { await rename(staging, file); } catch (error) { await unlink(staging); throw error; }
        committed.push(edit);
      }
    } catch (error) {
      if (assetCreated) await unlink(assetFile);
      for (const edit of committed.reverse()) {
        const file = await safePath(root, edit.file);
        if (edit.before === null) await unlink(file); else await writeFile(file, edit.before);
      }
      throw error;
    }
    const verification = await verifyIntegrationRecipe(root, recipe);
    return { ...verification, changedPaths: [...(assetCreated ? ["public/agent-ui.js"] : []), ...pending.map(edit => edit.file)] };
  } finally { await release?.(); }
}
