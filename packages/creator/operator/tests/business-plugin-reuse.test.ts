import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { businessResourceWrites, checkBusinessImplementation, type BusinessReference } from "../src/project/business-plugin-reuse";
import { planBusinessDirectory, writeBusinessDirectories } from "../src/project/business-plugin";

it("compares actual files and extends only owned resource directories", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "za38 reuse "));
  try {
    const dir = path.join(root, "plugin");
    await mkdir(dir);
    const file = path.join(dir, "a.ts");
    await writeFile(file, "original");
    const files = new Map([["a.ts", Buffer.from("original")]]);
    const group = planBusinessDirectory(root, dir, files);
    const ref: BusinessReference = {
      businessId: "a.test", pluginId: "test", layoutStatus: "placed", resources: [], files: ["plugin/a.ts"], dependencies: [],
    };
    expect(await checkBusinessImplementation(root, group, "b.test", [ref], [], [])).toBe("a.test");
    await expect(checkBusinessImplementation(root, group, "b.test", [], [], [])).rejects.toThrow("CONFLICT");
    await expect(checkBusinessImplementation(root, group, "b.test", [ref], ["private"], [])).rejects.toThrow("PRIVATE_RESOURCE");
    await writeFile(file, "edited");
    await expect(checkBusinessImplementation(root, group, "a.test", [ref], [], [])).rejects.toThrow("CONFLICT");
    await writeFile(file, "original");
    files.set("b.ts", Buffer.from("additional"));
    const writes = await businessResourceWrites(root, planBusinessDirectory(root, dir, files), new Set(ref.files));
    expect(writes.entries.map(item => item.relative)).toEqual(["b.ts"]);
    await writeBusinessDirectories(root, [], [writes], async () => {});
    expect(await readFile(file, "utf8")).toBe("original");
    expect(await readFile(path.join(dir, "b.ts"), "utf8")).toBe("additional");

    // Replacing a recorded resource file with a directory or removing a recorded plugin directory must report conflict.
    await rm(file);
    await mkdir(file);
    await expect(businessResourceWrites(root, planBusinessDirectory(root, dir, files), new Set(ref.files)))
      .rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
    await rm(dir, { recursive: true, force: true });
    await expect(checkBusinessImplementation(root, group, "a.test", [ref], [], []))
      .rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
    await writeFile(dir, "not a directory");
    await expect(checkBusinessImplementation(root, group, "a.test", [ref], [], []))
      .rejects.toThrow("BUSINESS_PLUGIN_CONFLICT");
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("creates the staging control directory before publishing files with progress tracking", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "za38 stage "));
  try {
    const dir = path.join(root, "plugins/sample");
    const group = planBusinessDirectory(root, dir, new Map([["index.ts", Buffer.from("export const ok = true;\n")]]));
    const events: string[] = [];
    await writeBusinessDirectories(root, ["sample"], [group], async () => {}, {
      async created(relative, staged) { events.push(staged ? `staged:${relative}` : `dir:${relative}`); },
      async published() { events.push("published"); },
    });
    expect(await readFile(path.join(dir, "index.ts"), "utf8")).toBe("export const ok = true;\n");
    expect(events).toContain("staged:plugins/sample/index.ts");
  } finally { await rm(root, { recursive: true, force: true }); }
});
