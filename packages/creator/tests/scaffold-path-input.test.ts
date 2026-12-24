import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { runCreateCLI } from "../src/scaffold/create-cli.js";
import { invalidWindowsName, outputPathIssue, versionFilenameIssue } from "../src/scaffold/path-input.js";
import { validBackendZipName } from "../src/scaffold/plugin-archive.js";
import { enUS } from "../src/ui/i18n/en-US.js";

const messages = enUS.scaffold;

it("separates Windows drive and UNC prefixes from portable output filenames", () => {
  for (const prefix of ["D:\\项目 路径", "\\\\host\\共享 目录"]) {
    const file = path.win32.join(prefix, "客户 助手.ZIP");
    expect(invalidWindowsName(path.win32.basename(file))).toBe(false);
    expect(validBackendZipName(path.win32.basename(file))).toBe(true);
    expect(validBackendZipName(file)).toBe(false);
  }
  for (const name of ["CON.zip", "nul.zip", "COM1.zip", "demo?.zip", "crm:1.zip"]) {
    expect(invalidWindowsName(name)).toBe(true);
    expect(validBackendZipName(name)).toBe(false);
  }
  for (const version of ["test/1", "test\\1", "1:2", "1\u0000"]) {
    expect(versionFilenameIssue(version, messages)).toBe(messages.pluginOutputVersionInvalid);
  }
  expect(versionFilenameIssue("1.2.3-rc.1+2026", messages)).toBeUndefined();
});

it("rejects non-directory parents before asking about project contents or probing the backend", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 目录 "));
  try {
    const file = path.join(root, "file");
    await writeFile(file, "existing");
    expect(outputPathIssue(root, "file/out.zip", messages)).toContain(file);
    expect(outputPathIssue(root, "out.zip", messages)).toBeUndefined();
    await expect(runCreateCLI(["--backend", "--locale", "en-US", path.join(file, "app")])).rejects.toThrow(file);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
