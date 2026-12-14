import { readFile } from "node:fs/promises";
import { isMap, isScalar, parseDocument } from "yaml";

export type BackendConfigErrorCode = "ZA38_BACKEND_CONFIG_READ_FAILED" | "ZA38_BACKEND_CONFIG_INVALID" | "ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS";
export class BackendConfigError extends Error {
  constructor(readonly code: BackendConfigErrorCode) { super(code); }
}

/** Only the top-level Agent name selects the chat endpoint. Nested model hosts,
 * URLs, prompts, and credentials are never used as frontend configuration. */
export function backendChatEndpoint(source: string): string {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length || !isMap(document.contents) || document.contents.items.length === 0) throw new BackendConfigError("ZA38_BACKEND_CONFIG_INVALID");
  if (document.contents.items.length !== 1) throw new BackendConfigError("ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS");
  const pair = document.contents.items[0];
  if (!pair || !isScalar(pair.key) || typeof pair.key.value !== "string" || !isMap(pair.value)) throw new BackendConfigError("ZA38_BACKEND_CONFIG_INVALID");
  const name = pair.key.value;
  if (!name || name.trim() !== name || name === "." || name === ".." || /[\\/\s?#\u0000-\u001f]/u.test(name)) throw new BackendConfigError("ZA38_BACKEND_CONFIG_INVALID");
  return "/" + encodeURIComponent(name);
}

export async function readBackendChatEndpoint(file: string): Promise<string> {
  let source: string;
  try { source = await readFile(file, "utf8"); }
  catch { throw new BackendConfigError("ZA38_BACKEND_CONFIG_READ_FAILED"); }
  return backendChatEndpoint(source);
}
