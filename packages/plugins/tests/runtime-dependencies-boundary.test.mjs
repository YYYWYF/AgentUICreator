import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkRuntimeDependencies,
  collectExternalSpecifiers,
  packageNameFromSpecifier,
} from "../scripts/check-runtime-dependencies.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));

describe("runtime and declaration dependency boundary", () => {
  it("extracts bare package names and ignores relative, absolute and node builtin specifiers", () => {
    expect(packageNameFromSpecifier("@ag-ui/core/schemas")).toBe("@ag-ui/core");
    expect(packageNameFromSpecifier("cn")).toBe("cn");
    expect(packageNameFromSpecifier("lucide-react/icons")).toBe("lucide-react");
    expect(packageNameFromSpecifier("./local.js")).toBeNull();
    expect(packageNameFromSpecifier("../parent.js")).toBeNull();
    expect(packageNameFromSpecifier("node:crypto")).toBeNull();
    expect(packageNameFromSpecifier("fs")).toBeNull();
  });

  it("collects static, dynamic and type-level imports while ignoring strings and comments", () => {
    const jsSpecifiers = collectExternalSpecifiers(
      "sample.js",
      `// import "commented-pkg";
      const literal = 'import "string-pkg"';
      import { a } from "@ag-ui/core/schemas";
      export { b } from "cn";
      export async function load() { return import("react"); }`,
    );
    expect(jsSpecifiers).toEqual(["@ag-ui/core/schemas", "cn", "react"]);

    const dtsSpecifiers = collectExternalSpecifiers(
      "sample.d.ts",
      `import type { RunAgentInput } from "@ag-ui/core";
      export const fn: typeof import("cn").cn;`,
    );
    expect(dtsSpecifiers).toEqual(["@ag-ui/core", "cn"]);
  });

  it("flags undeclared JS and declaration imports while ignoring dist/sources and dist/resources", async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), "plugins-runtime-deps-"));
    try {
      await writeFile(
        path.join(tempRoot, "package.json"),
        JSON.stringify({
          name: "@test/pkg",
          dependencies: { "@ag-ui/core": "1.0.3" },
          peerDependencies: { react: ">=18 <20" },
          devDependencies: { "@ag-ui/client": "1.0.3", clsx: "2.0.0" },
        }),
      );
      await mkdir(path.join(tempRoot, "dist/sources/takeover"), { recursive: true });
      await mkdir(path.join(tempRoot, "dist/resources/registry"), { recursive: true });
      await writeFile(path.join(tempRoot, "dist/ok.js"), `import { x } from "@ag-ui/core/schemas"; import "react"; export { x };`);
      await writeFile(path.join(tempRoot, "dist/bad.js"), `import { HttpAgent } from "@ag-ui/client"; export { HttpAgent };`);
      await writeFile(path.join(tempRoot, "dist/bad.d.ts"), `export const cn: typeof import("clsx").clsx;`);
      await writeFile(path.join(tempRoot, "dist/sources/takeover/ignored.js"), `import "vite";`);
      await writeFile(path.join(tempRoot, "dist/resources/registry/ignored.mjs"), `import "vite";`);

      const result = await checkRuntimeDependencies(tempRoot);
      expect(result.checkedFiles).toBe(3);
      expect(result.violations).toEqual([
        'dist/bad.d.ts imports undeclared dependency "clsx" (via "clsx")',
        'dist/bad.js imports undeclared dependency "@ag-ui/client" (via "@ag-ui/client")',
      ]);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("verifies @za38.03/agent-ui-plugins dist has no undeclared runtime or declaration dependencies", async () => {
    const result = await checkRuntimeDependencies(packageRoot);
    expect(result.violations).toEqual([]);
    expect(result.checkedFiles).toBeGreaterThan(0);
  });
});
