import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { runBackendUpgradeCLI } from "../src/scaffold/backend-upgrade.js";
import { runCreateCLI } from "../src/scaffold/create-cli.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { wrapAskPrompter } from "../src/scaffold/prompts.js";

it("localizes argument errors before creating a prompter and keeps parser codes", async () => {
  await expect(runCreateCLI(["--template"])).rejects.toThrow(/--template.*参数.*ERR_PARSE_ARGS_INVALID_OPTION_VALUE/u);
  await expect(runBackendUpgradeCLI(["upgrade", "--locale=en-US", "--yes=false"]))
    .rejects.toThrow(/--yes.*does not accept.*ERR_PARSE_ARGS_INVALID_OPTION_VALUE/u);
  await expect(runPluginCLI(["pack", "--ouut=private", "--locale", "en-US"]))
    .rejects.toThrow(/^Unknown option --ouut\..*ERR_PARSE_ARGS_UNKNOWN_OPTION/u);
  await expect(runPluginCLI(["pack", "--backend-dependency", "--bad"]))
    .rejects.toThrow(/--backend-dependency.*参数.*ERR_PARSE_ARGS_INVALID_OPTION_VALUE/u);
});

it("identifies pack fields without leaking dependency values or prompting for the next answer", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "za38 参数 "));
  const args = ["pack", "--id", "demo.crm", "--name", "CRM", "--release", "1.0.0"];
  try {
    const run = (...flags: string[]) => runPluginCLI([...args, ...flags], { root });
    await expect(runPluginCLI(["pack", "entry", "--id", "demo.crm", "--optional", "other"], { root }))
      .rejects.toThrow(/--optional.*entry/u);
    await expect(runPluginCLI(["pack", "entry", "--id", "demo.crm", "--backend-project", "missing"], { root }))
      .rejects.toThrow(/--backend-project.*missing.*TARGET_REQUIRED/u);
    await expect(run("--backend-project", "missing")).rejects.toThrow(/--backend-project.*missing.*TARGET_REQUIRED/u);
    await expect(run("--backend-project", ".", "--backend-source", "..\\other", "--locale=en-US"))
      .rejects.toThrow(/--backend-source.*relative.*BACKEND_SOURCE/u);
    await expect(run("--backend-project", ".", "--backend-source=")).rejects.toThrow(/--backend-source.*BACKEND_SOURCE/u);
    await expect(run("--backend-project", ".", "--backend-dependency", "bad https:\/\/secret@example.org"))
      .rejects.toThrow(/^(?!.*secret).*--backend-dependency.*BACKEND_SOURCE/u);
    await expect(run("--backend-archive", "missing.zip", "--locale", "en-US"))
      .rejects.toThrow(/--backend-archive.*missing.zip.*INVALID_BACKEND/u);
    await expect(run("--out", "missing/demo.zip", "--backend-archive", "missing.zip"))
      .rejects.toThrow(/--out.*父目录.*WRITE_FAILED/u);
    await writeFile(path.join(root, "crm.zip"), zipSync({ "plugin.yaml": strToU8("name: crm") }));
    await expect(run("--backend-project", ".", "--backend-archive", "crm.zip", "--backend-name="))
      .rejects.toThrow("业务插件用法");
    await expect(run("--backend-archive", "crm.zip", "--release", "1/0", "--locale", "en-US"))
      .rejects.toThrow(/--release.*--out/u);
    await expect(runPluginCLI(["pack", "--id", "con.demo", "--name", "CRM", "--release", "1.0.0", "--backend-archive", "crm.zip", "--locale", "en-US"], { root }))
      .rejects.toThrow(/^(?!.*--out).*WRITE_FAILED/u);
    const answers = ["2", "1", "crm.zip", "demo.crm", "", "unread"];
    const prompter = wrapAskPrompter(async () => answers.shift() ?? "");
    await expect(runPluginCLI(["pack"], { root, prompter })).rejects.toThrow(/名称.*DEFINITION_INVALID/u);
    expect(answers).toEqual(["unread"]);
    const versionAnswers = ["2", "1", "crm.zip", "demo.crm", "CRM", "", "unread"];
    const versionPrompter = wrapAskPrompter(async () => versionAnswers.shift() ?? "");
    await expect(runPluginCLI(["pack", "--out", "out.zip"], { root, prompter: versionPrompter }))
      .rejects.toThrow(/--release.*DEFINITION_INVALID/u);
    expect(versionAnswers).toEqual(["unread"]);
    expect(await readdir(root)).toEqual(["crm.zip"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
