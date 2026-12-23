import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { publishFile } from "../src/scaffold/plugin-publication.js";

vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

it("keeps the prior definition when a Windows sharing violation blocks replacement", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "占用 文件 "));
  const file = path.join(root, "definition.json");
  try {
    await writeFile(file, "previous");
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "EBUSY" }));
    await expect(publishFile(file, Buffer.from("new"), () => {}, undefined, { root, source: "previous" })).rejects.toMatchObject({ code: "EBUSY" });
    expect(await readFile(file, "utf8")).toBe("previous");
    expect((await readdir(root)).sort()).toEqual([".za38", "definition.json"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("publishes only verified bytes, keeps competing output and preserves edited definitions", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "发布 测试 "));
  const file = path.join(root, "v1.zip");
  const bytes = Buffer.from("complete");
  try {
    await expect(publishFile(file, bytes, () => { throw new Error("unreadable"); })).rejects.toThrow("unreadable");
    expect(await readdir(root)).toEqual([]);
    const controller = new AbortController();
    await expect(publishFile(file, bytes, () => controller.abort(), controller.signal)).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
    const results = await Promise.allSettled([bytes, Buffer.from("other")].map(data => publishFile(file, data, () => {})));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    await writeFile(file, "edited");
    await expect(publishFile(file, bytes, () => {}, undefined, { root, source: "old" })).rejects.toThrow("DEFINITION_INVALID");
    expect(await readFile(file, "utf8")).toBe("edited");
    await rm(file);
    await expect(publishFile(file, bytes, () => {}, undefined, { root, source: "edited" })).rejects.toThrow("DEFINITION_INVALID");
    expect(await readdir(root)).toEqual([".za38"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
