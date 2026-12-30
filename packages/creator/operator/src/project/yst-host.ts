import path from "node:path";
import { parseAgentUIProjectConfigJson } from "../framework/contracts/agent-ui-project";
import { readCreatorFileState } from "./creator-file-state";

function isLeadingStatement(text: string, line: string): boolean {
  const rest = text.replace(/^(?:\uFEFF)?(?:\s+|\/\/[^\r\n]*\r?\n|\/\*[\s\S]*?\*\/)*/u, "");
  return rest.startsWith(line);
}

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
  const source = parseAgentUIProjectConfigJson((await readCreatorFileState(root, ".agent-ui/project.json")).content ?? "").sourceRoot;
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
      if (isLeadingStatement(text, line)) return;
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
        throw new Error("YST_HOST_AUTH_REVIEW_REQUIRED: src/AgentMount.tsx");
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
