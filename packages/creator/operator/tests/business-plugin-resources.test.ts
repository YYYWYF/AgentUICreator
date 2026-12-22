// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { collectBusinessResources, planBusinessDependencies, resourceDestination } from "../src/project/business-plugin-resources";
import { resourcePackageInvocation } from "../src/project/ensure-resource-packages";
import { previewModulePaths } from "../src/project/business-plugin-bundle";

it.each(["D:\\", "\\\\server\\share\\"])("searches local and hoisted modules up to the Windows root %s", root => {
  const workspace = path.win32.join(root, "项目 space");
  const app = path.win32.join(workspace, "app");
  expect(previewModulePaths(app, path.win32)).toEqual(
    [app, workspace, root].map(dir => path.win32.join(dir, "node_modules")),
  );
});

it("maps only portable resource paths on Windows and keeps package arguments separate", () => {
  expect(path.win32.join("D:\\界面 src", resourceDestination("demo.group", "services/select.ts")))
    .toBe("D:\\界面 src\\services\\business\\demo.group\\select.ts");
  for (const key of ["services/../config.ts", "D:/outside", "assets/a\\b", "shared/.env", "plugins/shared/a"]) {
    expect(() => resourceDestination("demo.group", key)).toThrow();
  }
  expect(resourcePackageInvocation("npm", ["install", "@team/ui@1.0.0"], "win32", {}))
    .toEqual({ command: "npm.cmd", args: ['"install"', '"@team/ui@1.0.0"'], shell: true });
});

it("collects transitive imports once, retains host declarations and checks the installed version", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 deps "));
  try {
    const json = async (key: string, value: unknown) => {
      const file = path.join(root, key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(value));
    };
    await json("package.json", { dependencies: { "@team/ui": "^1.2.0" } });
    await mkdir(path.join(root, "src/shared"), { recursive: true });
    await writeFile(path.join(root, "src/shared/icon.ts"), 'export { Icon } from "@team/ui/icons";');
    const files = new Map([["view.ts", Buffer.from('import "../../shared/icon"; import "@team/ui";')]]);
    const result = await collectBusinessResources(root, path.join(root, "src"), "demo.group", "view", files);
    expect(result.dependencies).toEqual([{ name: "@team/ui", range: "^1.2.0" }]);
    expect([...result.resources.keys()]).toEqual(["shared/icon.ts"]);
    const host = { packageManager: "pnpm@9.0.0", dependencies: { existing: "2.0.0" } };
    await json("package.json", host);
    await json("node_modules/existing/package.json", { version: "2.0.0" });
    const deps = [...result.dependencies, ...result.dependencies, { name: "existing", range: "^2" }];
    const runner = vi.fn(async () => {
      await json("package.json", { ...host, dependencies: { ...host.dependencies, "@team/ui": "1.3.0" } });
      await json("node_modules/@team/ui/package.json", { version: "1.3.0" });
    });
    const preview = await planBusinessDependencies(root, deps);
    expect(preview.changes).toBe(true);
    expect(runner).not.toHaveBeenCalled();
    expect(await preview.apply(runner)).toEqual(["@team/ui@1.3.0", "existing@2.0.0"]);
    expect(runner).toHaveBeenCalledWith(root, { command: "pnpm", args: ["add", "--save-exact", expect.stringContaining("@team/ui@")] });
    const repeat = await planBusinessDependencies(root, deps);
    await repeat.apply(runner);
    expect(runner).toHaveBeenCalledTimes(1);
    await expect(planBusinessDependencies(root, [{ name: "existing", range: "^3" }])).rejects.toThrow("DEPENDENCY_CONFLICT");
    await expect(planBusinessDependencies(root, [{ name: "--config", range: "*" }])).rejects.toThrow("RESOURCE_INVALID");
    expect(JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).dependencies.existing).toBe("2.0.0");
    await rm(path.join(root, "node_modules/@team/ui"), { recursive: true });
    const repair = await planBusinessDependencies(root, deps);
    await expect(repair.apply(async () => json("node_modules/@team/ui/package.json", { version: "2.0.0" })))
      .rejects.toThrow("DEPENDENCY_CONFLICT");
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("handles CSS @import url(), root URLs, barrel directory imports, path collisions and unresolved aliases", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 res-edge "));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({ dependencies: {} }));
    await mkdir(path.join(root, "src/shared"), { recursive: true });
    await mkdir(path.join(root, "src/locales"), { recursive: true });
    await mkdir(path.join(root, "src/assets"), { recursive: true });
    await mkdir(path.join(root, "src/shared/assets"), { recursive: true });
    await writeFile(path.join(root, "src/locales/index.ts"), 'export const title = "ok";\n');
    await writeFile(path.join(root, "src/shared/part.css"), '.b { background: url("/static/logo.png"); }\n');
    await writeFile(path.join(root, "src/shared/main.css"), '@import url("./part.css");\n.a { background: url("../assets/icon.svg"); }\n');
    await writeFile(path.join(root, "src/assets/icon.svg"), "<svg/>");
    await writeFile(path.join(root, "src/shared/assets/icon.svg"), "<svg/>");

    const okFiles = new Map<string, Uint8Array>([
      ["index.ts", Buffer.from('import "../../locales";\nimport "../../shared/main.css";\n')],
    ]);
    const ok = await collectBusinessResources(root, path.join(root, "src"), "demo.group", "view", okFiles);
    expect([...ok.resources.keys()].sort()).toEqual(["assets/icon.svg", "locales/index.ts", "shared/main.css", "shared/part.css"]);
    expect(Buffer.from(okFiles.get("index.ts")!).toString("utf8")).toContain('import "../../shared/business/demo.group/locales";');
    expect(Buffer.from(ok.resources.get("shared/main.css")!).toString("utf8")).toContain('@import url("./part.css");');
    expect(Buffer.from(ok.resources.get("shared/main.css")!).toString("utf8")).toContain('url("./assets/icon.svg")');
    expect(Buffer.from(ok.resources.get("shared/part.css")!).toString("utf8")).toContain('url("/static/logo.png")');

    const collisionFiles = new Map<string, Uint8Array>([
      ["index.ts", Buffer.from('import "../../assets/icon.svg";\nimport "../../shared/assets/icon.svg";\n')],
    ]);
    await expect(collectBusinessResources(root, path.join(root, "src"), "demo.group", "view", collisionFiles))
      .rejects.toThrow("BUSINESS_PLUGIN_RESOURCE_INVALID");

    const aliasFiles = new Map<string, Uint8Array>([
      ["index.ts", Buffer.from('import { x } from "@app/utils";\nexport { x };\n')],
    ]);
    await expect(collectBusinessResources(root, path.join(root, "src"), "demo.group", "view", aliasFiles))
      .rejects.toThrow("BUSINESS_PLUGIN_RESOURCE_INVALID");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects mutually incompatible required npm ranges even without node_modules or semver host declarations", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 dep conflict "));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "app",
      dependencies: { "demo-lib": "latest", "wild-lib": "*" },
    }));
    await expect(planBusinessDependencies(root, [
      { name: "demo-lib", range: "^1.0.0" },
      { name: "demo-lib", range: "^2.0.0" },
    ])).rejects.toThrow("BUSINESS_PLUGIN_DEPENDENCY_CONFLICT");
    await expect(planBusinessDependencies(root, [
      { name: "wild-lib", range: "1 || 2" },
      { name: "wild-lib", range: "2 || 3" },
      { name: "wild-lib", range: "1 || 3" },
    ])).rejects.toThrow("BUSINESS_PLUGIN_DEPENDENCY_CONFLICT");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
