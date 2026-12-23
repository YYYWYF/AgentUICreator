import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function reply(value: unknown, code = 0) {
  return { code, stdout: JSON.stringify(value), stderr: "" };
}

export const manifest = { schema_version: 1, name: "crm", version: "0.1.0", assets: ["tool"] };
export const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function backendReply(args: string[], root: string) {
  if (args[3] === "list") return reply({ ok: true, plugins: [] });
  const source = args[4]!;
  const common = {
    ok: true, source, archive_sha256: sha(await readFile(source)), warnings: [], future: true,
    dependencies: [{ requirement: "requests>=2.28", name: "requests", ok: false, installed: null, reason: "missing" }],
    undeclared_modules: ["extra_module"], core: { ok: null, message: "unknown" },
  };
  if (args[3] === "inspect") return reply({ ...common, manifest, file_count: 2, uncompressed_size: 230 });
  if (args[3] !== "install") throw new Error("Unexpected invocation");
  if (!args.includes("--agent") && !args.includes("--all-agents")) {
    const folder = path.join(root, "plugin", manifest.name);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "plugin.yaml"), JSON.stringify(manifest));
  }
  return reply({ ...common, name: manifest.name, version: manifest.version, target: path.join(root, "plugin", "crm"),
    env: { missing: [{ name: "CRM_KEY", required: true }], empty: [], written: [] } });
}
