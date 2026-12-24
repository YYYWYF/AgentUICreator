import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { zhCN } from "../ui/i18n/zh-CN.js";
import { checkBackendZip, maxArchiveBytes, validBackendZipName } from "./plugin-archive.js";

/** A localized field error replaces the generic diagnostic but retains its CLI code. */
export class PluginInputError extends Error {
  constructor(
    code: keyof typeof zhCN.pluginErrors,
    readonly hint: string,
  ) {
    super(code);
  }
}

/** Check the file before loading it. Backend payloads remain opaque and are never extracted. */
export async function readPluginZip(
  file: string, kind: "backend" | "business", messages: typeof zhCN.scaffold, options: { flag?: boolean } = {},
): Promise<Buffer> {
  const code = kind === "backend" ? "BUSINESS_PLUGIN_INVALID_BACKEND" : "BUSINESS_PLUGIN_INVALID_ZIP";
  const prefix = kind === "backend" && options.flag !== false ? "--backend-archive " : "";
  const failure = (hint: string) => new PluginInputError(code, prefix + hint + " " + file);
  if (kind === "backend" && !validBackendZipName(path.basename(file))) throw failure(messages.pluginBackendZipName);
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) throw failure(messages.pluginZipUnreadable);
  if (info.size > maxArchiveBytes) throw failure(messages.pluginZipTooLarge);
  const bytes = await readFile(file).catch(() => { throw failure(messages.pluginZipUnreadable); });
  if (kind === "backend") {
    try { checkBackendZip(bytes); }
    catch { throw failure(messages.pluginBackendZipInvalid); }
  }
  return bytes;
}
