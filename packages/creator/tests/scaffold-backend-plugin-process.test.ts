import path from "node:path";
import { expect, it } from "vitest";
import { diagnostic, executePython, parsePluginResponse, sameAbsolutePath } from "../src/scaffold/backend-plugin-process.js";
import { reply } from "./backend-plugin-fixture.js";

it("preserves Windows and UNC arguments, UTF-8 and nonzero exits without a shell", async () => {
  const paths = ["C:\\项目 & (A)\\plugin.zip", "\\\\host\\share\\开发 环境\\文件.zip"];
  for (const file of paths) {
    expect(sameAbsolutePath(file, file.replaceAll("\\", "/"), path.win32)).toBe(true);
    expect(sameAbsolutePath(file, file + ".other", path.win32)).toBe(false);
  }
  const script = 'console.log(JSON.stringify([process.env.PYTHONIOENCODING, process.env.PYTHONUTF8, ...process.argv.slice(1)])); console.error("错误"); process.exitCode=1';
  const result = await executePython(process.execPath, ["-e", script, ...paths], process.cwd(), new AbortController().signal);
  expect(result.code).toBe(1);
  expect(result.stderr.trim()).toBe("错误");
  expect(JSON.parse(result.stdout)).toEqual(["utf-8", "1", ...paths]);
});

it("distinguishes a failed start from timeout and cancellation", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  expect(await executePython("missing-python-xx", [], process.cwd(), signal)).toMatchObject({ startError: "ENOENT" });
  const args = ["-e", "setInterval(() => {}, 500)"];
  expect(await executePython(process.execPath, args, process.cwd(), signal, 30)).toMatchObject({ timedOut: true });
  const running = executePython(process.execPath, args, process.cwd(), signal);
  controller.abort();
  expect(await running).toMatchObject({ cancelled: true });
});

it("rejects invalid, partial and interrupted JSON receipts and sanitizes stderr", () => {
  const partial = { ok: false, results: [{ scope: "one" }], failures: [{ scope: "two", code: "plugin_exists", message: "conflict", exit_code: 2 }] };
  expect(() => parsePluginResponse("install", reply(partial, 1))).toThrow(/UNKNOWN/u);
  expect(() => parsePluginResponse("install", { ...reply({}, 2), stdout: "", stderr: "plugin_exists: C:\\项目: test" })).toThrow(/FAILED/u);
  expect(() => parsePluginResponse("install", { ...reply({}), stdout: "invalid" })).toThrow(/UNKNOWN/u);
  expect(() => parsePluginResponse("list", reply({ ok: true }))).toThrow(/FAILED/u);
  expect(() => parsePluginResponse("list", { ...reply({ ok: true, plugins: [] }), timedOut: true })).toThrow(/FAILED/u);
  expect(() => parsePluginResponse("install", reply({ ok: true, name: "test" }))).toThrow(/UNKNOWN/u);
  expect(diagnostic("requires za38-02-agent-core>=0.1.15, !=0.1.16, <=1.0, ~=0.2, pkg==1.2.3")).toBe(
    "requires za38-02-agent-core>=0.1.15, !=0.1.16, <=1.0, ~=0.2, pkg==1.2.3",
  );
  for (const sensitive of ["token=secret", "FOO=bar", "=value", "https://user:pass@host/pkg", "Bearer abc"]) {
    expect(diagnostic(sensitive)).toBe("[…]");
  }
});
