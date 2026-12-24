import { statSync } from "node:fs";
import path from "node:path";
import type { zhCN } from "../ui/i18n/zh-CN.js";

type Messages = typeof zhCN.scaffold;
const invalidFilenameChars = /[<>:"/\\|?*\u0000-\u001f]/u;

/** File creation is exclusive and non-recursive. Check the parent without probing with a write. */
export function parentDirectoryIssue(target: string, messages: Messages): string | undefined {
  const parent = path.dirname(target);
  try {
    if (statSync(parent).isDirectory()) return;
  } catch {
    // Missing and inaccessible parents both require choosing a usable directory.
  }
  return messages.pathParentInvalid.replace("{0}", () => parent);
}

/** Validate only the file component, never the drive or UNC prefix. */
export function invalidWindowsName(name: string): boolean {
  return invalidFilenameChars.test(name) || /[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(name);
}

export function versionFilenameIssue(version: string, messages: Messages): string | undefined {
  if (!version.trim() || invalidFilenameChars.test(version)) return messages.pluginOutputVersionInvalid;
  return undefined;
}

export function outputPathIssue(root: string, input: string, messages: Messages): string | undefined {
  const target = path.resolve(root, input);
  const name = path.basename(target);
  if (!/^.+\.zip$/iu.test(name) || invalidWindowsName(name) || /[\\/]$/u.test(input)) return messages.pluginOutputPathInvalid;
  return parentDirectoryIssue(target, messages);
}
