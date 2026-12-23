import { lstat, readFile, readdir, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { projectRelativePath } from "./agent-ui-project-paths";
import { COMPOSITION_REVISION_PATH, recoverPendingAppUITransaction, TRANSACTION_JOURNAL_PATH } from "./app-ui-transaction";
import { resourceDestination } from "./business-plugin-resources";
import { businessStagingPath, planBusinessDirectory, validateBusinessSource, type BusinessPluginSource } from "./business-plugin";
import { resourcePaths } from "./optional-resource-paths";
import { readOptionalBuffer } from "./source-registry/lock";
import { assertNoSymbolicLinkTraversal, resolveProjectPath } from "./source-registry/path-policy";

function uncertain(): never { throw new Error("BUSINESS_PLUGIN_RECOVERY_REQUIRED"); }

/** Read only the three Operator outputs. A journal from another operation is never adopted. */
export async function businessProjectState(root: string) {
  const { paths } = await resourcePaths(root);
  const outputs: Record<string, string | null> = {};
  for (const file of [paths.appUIModelPath, paths.generatedPluginRegistryPath, path.join(path.dirname(paths.appUIModelPath), COMPOSITION_REVISION_PATH)]) {
    const relative = projectRelativePath(root, file);
    await assertNoSymbolicLinkTraversal(root, relative);
    outputs[relative] = (await readOptionalBuffer(file))?.toString() ?? null;
  }
  await assertNoSymbolicLinkTraversal(root, TRANSACTION_JOURNAL_PATH);
  const journal = await readOptionalBuffer(path.join(root, TRANSACTION_JOURNAL_PATH));
  return { outputs, journal: journal?.toString() ?? null };
}

/** Bind recovery to the same prepared transaction and its exact intended outputs. */
export async function recoverBusinessTransaction(root: string, transactionId: string, outputs: Record<string, string | null>) {
  const { journal } = await businessProjectState(root);
  if (!journal) uncertain();
  const pending = JSON.parse(journal) as { transactionId: string; files: { relativePath: string; after: { source: string } }[] };
  if (pending.transactionId !== transactionId || pending.files.some(file =>
    outputs[file.relativePath.replaceAll("\\", "/")] !== file.after.source)) uncertain();
  await recoverPendingAppUITransaction(root);
}

/** Only undo tracked, still-identical creations. Derive the allowlist again from the validated archive. */
export async function reconcileBusinessWrites(
  root: string, id: string, sources: BusinessPluginSource[], resources: Map<string, Uint8Array>,
  created: { relative: string; identity: string; stagingToken?: string | undefined; stagingOnly?: boolean }[],
  protectedPaths: string[], action: "undo" | "verify",
) {
  const { paths } = await resourcePaths(root);
  const files = new Map<string, Uint8Array>();
  const directories = new Set<string>();
  function allow(file: string, bytes: Uint8Array) {
    const relative = projectRelativePath(root, file);
    files.set(relative, bytes);
    for (let dir = path.posix.dirname(relative); dir !== "."; dir = path.posix.dirname(dir)) directories.add(dir);
  }
  for (const source of sources) {
    validateBusinessSource(source);
    const group = planBusinessDirectory(root, path.join(paths.pluginsRoot, source.pluginId), source.files);
    for (const entry of group.entries) allow(entry.file, entry.bytes);
  }
  for (const [key, bytes] of resources) allow(resolveProjectPath(paths.sourceRoot, resourceDestination(id, key), "Business resource"), bytes);
  const check = async ({ relative, identity }: typeof created[number]) => {
    const file = resolveProjectPath(root, relative, "Business creation");
    await assertNoSymbolicLinkTraversal(root, relative);
    const stat = await lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (!stat) return;
    if ([stat.dev, stat.ino, stat.birthtimeNs].join("-") !== identity || protectedPaths.includes(relative)) uncertain();
    if (stat.isDirectory() && directories.has(relative)) return { file, folder: true };
    const bytes = files.get(relative);
    if (!stat.isFile() || !bytes || !(await readFile(file)).equals(bytes)) uncertain();
    return { file, folder: false };
  };
  if (action === "verify") {
    for (const [relative, bytes] of files) {
      await assertNoSymbolicLinkTraversal(root, relative);
      if (!(await readOptionalBuffer(resolveProjectPath(root, relative, "Business source")))?.equals(bytes)) uncertain();
    }
    return;
  }
  // A crash on either side of link() can leave one or both names for the same file.
  const tracked = created.filter(item => !item.stagingOnly);
  for (const { relative, identity, stagingToken } of created) {
    if (!stagingToken) continue;
    const bytes = files.get(relative);
    if (!bytes || !/^[a-f0-9-]{36}$/u.test(stagingToken)) uncertain();
    const staging = businessStagingPath(stagingToken);
    files.set(staging, bytes);
    tracked.push({ relative: staging, identity });
  }
  const names = new Set(tracked.map(item => item.relative));
  for (const item of tracked) {
    const entry = await check(item);
    if (entry?.folder && (await readdir(entry.file)).some(name => !names.has(path.posix.join(item.relative, name)))) uncertain();
  }
  for (const item of tracked.reverse()) {
    const entry = await check(item);
    if (!entry) continue;
    if (!entry.folder) await unlink(entry.file);
    else await rmdir(entry.file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOTEMPTY" || error.code === "EEXIST") uncertain();
      throw error;
    });
  }
}
