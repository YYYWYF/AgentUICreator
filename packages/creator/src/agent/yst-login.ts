import path from "node:path";
import { z } from "zod";
import { addAgentUIPlugin, completePluginEnablement, getAgentUIPluginInstances, preparePluginEnablement } from "@za38.03/agent-ui-creator/project/commands";
import { projectCommandPaths } from "./activity.js";
import { creatorContentHash, readCreatorFileState, replaceCreatorFileAtomically } from "./files/creatorFileState.js";
import { cancelExecution } from "./execution-decision.js";
import { defaultAgentMessages } from "./messages.js";
import type { AddCreatorTool, ConfirmCreatorTool, ToolContext } from "./tool-handlers.js";

const id = "yst-login";
const name = "connect_yst_login";

function replaceOnce(text: string, from: string, to: string, file: string) {
  if (text.includes(to)) {
    const remaining = text.replace(to, "");
    if (remaining.includes(to) || remaining.includes(from)) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + file);
    return text;
  }
  if (text.split(from).length !== 2) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + file);
  return text.replace(from, () => to);
}

/** Only known frontend seams may be changed. The model cannot supply paths, code or proxy targets. */
export async function planYstHost(root: string) {
  const { source } = await projectCommandPaths(root);
  const html = await readCreatorFileState(root, "index.html");
  const scripts = html.content?.match(/<script\b[^>]*>/giu);
  const entry = scripts?.length === 1 && scripts[0];
  if (!entry || !/\ssrc=["']\/?src\/main\.tsx["']/u.test(entry) || !/\stype=["']module["']/u.test(entry)) {
    throw new Error("YST_IMPORT_ORDER_REVIEW_REQUIRED: index.html");
  }
  if (!/^[\p{L}\p{N}_./ -]+$/u.test(source)) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED");
  const relative = path.posix.relative("src", source);
  const prefix = (relative.startsWith("../") ? "" : "./") + relative + (relative ? "/" : "");
  const history = source + "/plugins/conversation-data-source/definition.ts";
  const data = source + "/services/conversations/data-source.ts";
  const changes = [];
  for (const file of ["src/main.tsx", "src/AgentMount.tsx", history, data, "vite.config.ts"]) {
    const before = await readCreatorFileState(root, file);
    if (!before.content) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + file);
    const newline = before.content.includes("\r\n") ? "\r\n" : "\n";
    const original = before.content;
    let text = original;
    const diff: string[] = [];
    const prepend = (line: string) => {
      if (text.startsWith(line)) return;
      if (text.includes(line)) throw new Error("YST_IMPORT_ORDER_REVIEW_REQUIRED: " + file);
      text = line + newline + text;
      diff.push("+ " + line);
    };
    const change = (from: string, to: string) => {
      const next = replaceOnce(text, from, to, file);
      if (next !== text) diff.push("- " + from, "+ " + to);
      text = next;
    };
    if (file === "src/main.tsx") {
      if (!text.includes("createRoot")) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + file);
      prepend('import "' + prefix + 'services/auth/bootstrap-callback";');
    } else if (file === "src/AgentMount.tsx") {
      if (/\{\s*\.\.\./u.test(text) || /\b(?:user|request|beforeRequest)\s*=/u.test(text) || (/\bfetch\s*=/u.test(text) && !text.includes("fetch={ystRequest}"))) {
        throw new Error("YST_HOST_AUTH_REVIEW_REQUIRED");
      }
      prepend('import { ystFetch } from "' + prefix + 'services/auth/yst-client";');
      change("export function AgentMount()", "const ystRequest = ystFetch();" + newline + newline + "export function AgentMount()");
      change("endpoint={connection.endpoint}", "endpoint={connection.endpoint}" + newline + "      fetch={ystRequest}");
    } else if (file === history) {
      prepend("import { ystFetch } from '../../services/auth/yst-client';");
      const transport = "createAgentBackendTransport({ development, agentId: application?.agentId }).fetch";
      change("fetch: " + transport, "fetch: ystFetch(application?.agentId, " + transport + ")");
      if (!text.includes("credentials: 'omit'")) {
        change("            endpoint,", "            endpoint," + newline +
          "            ...(getPreviewAgentEnvironment(development, application?.agentId) ? { connection: { headers: () => ({}), credentials: 'omit' as const } } : {}),");
      }
    } else if (file === data) {
      if (!text.includes("connection = conversationConnection")) {
        change("  fetch?: typeof globalThis.fetch;", "  fetch?: typeof globalThis.fetch;" + newline +
          "  connection?: Pick<typeof conversationConnection, 'headers' | 'credentials'>;");
        change("  fetch: request = globalThis.fetch.bind(globalThis),", "  connection = conversationConnection," + newline +
          "  fetch: request = globalThis.fetch.bind(globalThis),");
        for (const key of ["credentials", "headers()"]) {
          const originalAccess = "conversationConnection." + key;
          if (!text.includes(originalAccess)) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + data);
          text = text.replaceAll(originalAccess, "connection." + key);
          diff.push(originalAccess + " → connection." + key);
        }
      }
    } else if (!text.includes('"/api/auth": { target: backend.origin, changeOrigin: true }')) {
      if (text.includes("/api/auth")) throw new Error("YST_CUSTOM_HOST_REVIEW_REQUIRED: " + file);
      change("proxy: { [proxyPath]:", 'proxy: { "/api/auth": { target: backend.origin, changeOrigin: true }, [proxyPath]:');
    }
    if (original !== text) changes.push({ file, before, text, diff });
  }
  return changes;
}

async function plan(root: string) {
  const preparation = await preparePluginEnablement(root, id);
  if (preparation.packages.length) throw new Error("PLUGIN_ENABLEMENT_DEPENDENCIES_REQUIRED");
  const { source, model } = await projectCommandPaths(root);
  const modelHash = (await readCreatorFileState(root, model)).hash;
  for (const [file, required] of [
    ["auth/session.ts", "YstUser"], ["auth/session.ts", "connected"], ["hooks/useAuthSession.ts", "beginLogin"],
    ["auth/yst-client.ts", "acquireYstSession"], ["auth/bootstrap-callback.ts", "consumeCallback"],
    ["auth/bootstrap-callback.ts", "returnQuery"],
    ["hooks/useYstUser.ts", "useYstUser"],
  ] as const) {
    const state = await readCreatorFileState(root, source + "/services/" + file);
    if (state.exists && !state.content?.includes(required)) throw new Error("YST_MERGE_EXISTING_SERVICE: " + file);
  }
  const instances = (await getAgentUIPluginInstances(root)).filter(item => item.pluginId === id);
  if (instances.length > 1 || instances.some(item => !item.enabled)) throw new Error("YST_INSTANCE_REVIEW_REQUIRED");
  const insert = !instances.length;
  const changes = await planYstHost(root);
  const summary = { create: preparation.files, applicationPlugins: insert ? [id] : [],
    edits: changes.map(({ file, diff }) => ({ file, diff })) };
  const html = await readCreatorFileState(root, "index.html");
  const hash = creatorContentHash(JSON.stringify([preparation.stateHash, modelHash, html.hash, summary, changes.map(change => change.before.hash)]));
  return { preparation, changes, summary, hash, insert, modelHash };
}

/** Use the same confirmation, change tracking and recovery facilities as the other Creator tools. */
export function registerYstLogin(add: AddCreatorTool, context: ToolContext, confirm: ConfirmCreatorTool) {
  add(name, "Preview or confirm official YST standalone login. Installs the npm application, connects standard frontend Host files and inserts one application gate. No backend edits.",
    z.object({ preview: z.boolean() }).strict(), async ({ preview }) => {
      if (context.readOnly && !preview) throw new Error("TOOL_PERMISSION_DENIED");
      const proposed = await plan(context.root);
      if (preview) return proposed.summary;
      if (!proposed.insert && !proposed.preparation.files.length && !proposed.changes.length) {
        return { changed: false, ...proposed.summary };
      }
      const messages = context.messages ?? defaultAgentMessages;
      const key = "yst-" + proposed.hash;
      return confirm(name, [{ id: key, question: messages.ystQuestion, description: JSON.stringify(proposed.summary, null, 2),
        options: [{ id: "approve", label: messages.ystApply }, { id: "decline", label: messages.cancel }],
        selectionMode: "single", minSelections: 1, maxSelections: 1 }], async answers => {
        if (answers[key]?.[0] !== "approve") return cancelExecution(context, name);
        context.signal.throwIfAborted();
        await context.validation?.ensureBaseline();
        const current = await plan(context.root);
        if (current.hash !== proposed.hash) throw new Error("YST_PLAN_STALE");
        const run = async (apply: () => Promise<string[]>, plannedFiles?: readonly string[]) => {
          const before = await context.activity.captureSource(plannedFiles);
          context.signal.throwIfAborted();
          let changedPaths: string[] | undefined;
          try { changedPaths = await apply(); }
          finally { await context.activity.observeOperatorChanges(before, changedPaths ? { changedPaths } : undefined); }
        };
        const applyChange = async ({ file, before, text }: typeof current.changes[number]) => {
          context.signal.throwIfAborted();
          await context.activity.capture(file);
          await replaceCreatorFileAtomically(context.root, file, text, before, context.signal);
          context.activity.recordAfter(file, { exists: true, content: text, hash: creatorContentHash(text) });
          context.activity.revision++;
          await context.activity.observations.observe(file);
        };
        // Vite restarts on config changes. Start that restart before any module can request a page reload.
        // RunActivity preserves first-write order for undo and reapply as well.
        const proxy = current.changes.find(change => change.file === "vite.config.ts");
        if (proxy) await applyChange(proxy);
        if (current.preparation.files.length) {
          await run(async () => (await completePluginEnablement(context.root, current.preparation)).createdPaths, current.preparation.files);
        }
        for (const change of current.changes) {
          if (change !== proxy) await applyChange(change);
        }
        if (current.insert) await run(async () => (await addAgentUIPlugin(context.root, id, current.modelHash)).changedPaths);
        return { status: "applied", ...current.summary };
      }, proposed.hash);
    });
}
