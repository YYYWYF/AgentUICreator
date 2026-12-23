import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { installationRecords, installationTarget, targetKey } from "../src/scaffold/plugin-installation-record.js";

it("normalizes Windows drive and UNC targets without accepting another workspace", () => {
  for (const base of ["C:/项目 1", "//server/share/项目 1"]) {
    expect(targetKey(base, base + "/./apps/../apps/客服", path.win32)).toBe("apps/客服");
    expect(targetKey(base, base, path.win32)).toBe(".");
    expect(() => targetKey(base, base + "/../other", path.win32)).toThrow("TARGET_REQUIRED");
    expect(() => targetKey(base, "D:/other", path.win32)).toThrow("TARGET_REQUIRED");
  }
});

it("resolves physical aliases and saves only confirmed workspace-relative targets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 记录 "));
  try {
    await mkdir(path.join(root, "app"));
    const link = process.platform === "win32" ? "junction" : "dir";
    await symlink(path.join(root, "app"), path.join(root, "alias"), link);
    await symlink(path.dirname(root), path.join(root, "outside"), link);
    expect((await installationTarget(root, "./alias")).key).toBe("app");
    await expect(installationTarget(root, "outside")).rejects.toThrow("TARGET_REQUIRED");
    const id = "team.plugin";
    const store = await installationRecords(root, id, true);
    expect(existsSync(path.join(root, ".za38"))).toBe(false);
    await store.save({ ...store.current, backend: { ".": { status: "installed", version: "1.0.0" } } });
    const file = path.join(root, ".za38/plugins/team.plugin.json");
    expect(await readFile(file, "utf8")).not.toContain(root);
    expect((await installationRecords(root, "other.team", true)).peers[0]?.backend["."]?.version).toBe("1.0.0");
    const stale = await installationRecords(root, id, true);
    await store.save({ ...store.current, backend: { ...store.current.backend, agent: { status: "installed", version: "2" } } });
    await expect(stale.unchanged()).rejects.toThrow("RECORD_CHANGED");
    expect(Object.keys(store.current.backend)).toEqual([".", "agent"]);
    const withPeers = await installationRecords(root, id, true);
    const peer = await installationRecords(root, "new.peer", true);
    await peer.save({ ...peer.current, backend: { ".": { status: "installed", version: "1.0.0" } } });
    await expect(withPeers.unchanged()).rejects.toThrow("RECORD_CHANGED");
    await writeFile(file, JSON.stringify({ id, frontend: {}, backend: { "apps/a/": { status: "installed", version: "1.0.0" } } }));
    await expect(installationRecords(root, id, false)).rejects.toThrow("RECORD_INVALID");
    await writeFile(file, "{}");
    await expect(installationRecords(root, id, false)).rejects.toThrow("RECORD_INVALID");
  } finally { await rm(root, { recursive: true, force: true }); }
});
