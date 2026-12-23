import { randomUUID } from "node:crypto";
import { link, lstat, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

/** Publish complete files within one filesystem. Never rename over a competing new release. */
export async function publishFile(
  file: string, bytes: Uint8Array, verify: (value: Buffer) => void, signal?: AbortSignal, previous?: string,
): Promise<string | undefined> {
  signal?.throwIfAborted();
  const temporary = path.join(path.dirname(file), "." + randomUUID() + ".tmp");
  const handle = await open(temporary, "wx");
  let cleanup: string | undefined;
  try {
    try {
      await handle.writeFile(bytes, { signal });
      await handle.sync();
    } finally { await handle.close(); }
    const actual = await readFile(temporary);
    if (!actual.equals(bytes)) throw new Error("BUSINESS_PLUGIN_WRITE_FAILED");
    verify(actual);
    if (previous !== undefined) {
      const info = await lstat(file).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      });
      if (!info?.isFile() || await readFile(file, "utf8") !== previous) {
        throw new Error("BUSINESS_PLUGIN_DEFINITION_INVALID");
      }
      signal?.throwIfAborted();
      await rename(temporary, file);
    } else {
      signal?.throwIfAborted();
      try { await link(temporary, file); }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "EEXIST") throw new Error("BUSINESS_PLUGIN_OUTPUT_EXISTS", { cause });
        throw cause;
      }
    }
  } finally {
    // A leftover temporary name does not invalidate an already published file.
    try { await rm(temporary, { force: true }); }
    catch { cleanup = temporary; }
  }
  return cleanup;
}
