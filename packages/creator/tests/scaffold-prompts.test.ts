import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { businessProjectState, listBusinessPlugins, planBusinessBundleInstall, planBusinessPluginCreation } from "@za38.03/agent-ui-creator/project/dev";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { backendReply } from "./backend-plugin-fixture.js";
import { runBackendUpgradeCLI } from "../src/scaffold/backend-upgrade.js";
import { resolveBackendSource } from "../src/scaffold/backend-plugin-source.js";
import { runCreateCLI } from "../src/scaffold/create-cli.js";
import { createPlugin } from "../src/scaffold/plugin-authoring.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { choosePackage } from "../src/scaffold/plugin-definition.js";
import { createScaffoldPrompter, wrapAskPrompter, type ClackAdapter } from "../src/scaffold/prompts.js";
import { enUS } from "../src/ui/i18n/en-US.js";
import { zhCN } from "../src/ui/i18n/zh-CN.js";

vi.mock("@za38.03/agent-ui-creator/project/dev", async importOriginal => ({
  ...await importOriginal<typeof import("@za38.03/agent-ui-creator/project/dev")>(),
  inspectBusinessPluginIds: async () => (id: string) => {
    if (id === "composer") return "official";
    if (["crm-card", "crm-card-2"].includes(id)) return "occupied";
    return undefined;
  },
  businessProjectState: vi.fn(),
  listBusinessPlugins: vi.fn(),
  planBusinessBundleInstall: vi.fn(),
  planBusinessPluginCreation: vi.fn(),
}));

const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

const cancelSymbol = Symbol("clack:cancel");

function createStubAdapter(responses: {
  text?: (string | symbol)[];
  confirm?: (boolean | symbol)[];
  select?: (string | symbol)[];
  multiselect?: (string[] | symbol)[];
}) {
    const calls = {
    text: [] as Parameters<ClackAdapter["text"]>[0][],
    confirm: [] as Parameters<ClackAdapter["confirm"]>[0][],
    select: [] as Parameters<ClackAdapter["select"]>[0][],
    multiselect: [] as Parameters<ClackAdapter["multiselect"]>[0][],
    intro: [] as (string | undefined)[],
    outro: [] as (string | undefined)[],
    info: [] as string[],
    success: [] as string[],
    warn: [] as string[],
    note: [] as { message?: string | undefined; title?: string | undefined }[],
    spinnerEvents: [] as string[],
  };
  const adapter: ClackAdapter = {
    async text(opts) {
      calls.text.push(opts);
      const next = responses.text?.shift();
      return next ?? opts.defaultValue ?? "";
    },
    async confirm(opts) {
      calls.confirm.push(opts);
      const next = responses.confirm?.shift();
      return next ?? opts.initialValue ?? false;
    },
    select: (async <Value>(opts: Parameters<ClackAdapter["select"]>[0]) => {
      calls.select.push(opts);
      const next = responses.select?.shift();
      return (next ?? opts.initialValue ?? opts.options[0]?.value) as Value | symbol;
    }) as ClackAdapter["select"],
    multiselect: (async <Value>(opts: Parameters<ClackAdapter["multiselect"]>[0]) => {
      calls.multiselect.push(opts);
      const next = responses.multiselect?.shift();
      return (next ?? opts.initialValues ?? []) as Value[] | symbol;
    }) as ClackAdapter["multiselect"],
    isCancel(value: unknown): value is symbol {
      return value === cancelSymbol;
    },
    intro(title) {
      calls.intro.push(title);
    },
    outro(message) {
      calls.outro.push(message);
    },
    info(message) {
      calls.info.push(message);
    },
    success(message) {
      calls.success.push(message);
    },
    warn(message) {
      calls.warn.push(message);
    },
    note(message, title) {
      calls.note.push({ message, title });
    },
    spinner() {
      return {
        start(msg?: string) {
          calls.spinnerEvents.push(`start:${msg ?? ""}`);
        },
        stop(msg?: string) {
          calls.spinnerEvents.push(`stop:${msg ?? ""}`);
        },
        error(msg?: string) {
          calls.spinnerEvents.push(`error:${msg ?? ""}`);
        },
      };
    },
  };
  return { adapter, calls };
}

function retryInvalidText(adapter: ClackAdapter) {
  const errors: string[] = [];
  const read = adapter.text;
  adapter.text = async opts => {
    for (;;) {
      const next = await read(opts);
      if (typeof next !== "string") return next;
      const issue = typeof opts.validate === "function" ? await opts.validate(next) : undefined;
      if (!issue) return next;
      errors.push(String(issue));
      if (errors.length > 10) throw new Error("Unexpected retry");
    }
  };
  return errors;
}

describe("scaffold @clack/prompts adapter", () => {
  it("delegates select, multiselect, confirm and text to clack in interactive mode", async () => {
    const { adapter, calls } = createStubAdapter({
      text: ["   "],
      confirm: [true],
      select: ["b"],
      multiselect: [["1", "2"]],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });

    expect(prompter.isInteractive).toBe(true);
    await expect(prompter.text({ message: "版本", defaultValue: "1.0.0" })).resolves.toBe("1.0.0");
    expect(calls.text[0]).toMatchObject({ message: "版本", defaultValue: "1.0.0", placeholder: "1.0.0" });

    await expect(prompter.confirm({ message: "确认安装？[y/N] " })).resolves.toBe(true);
    expect(calls.confirm[0]).toMatchObject({ message: "确认安装？", active: "是", inactive: "否", initialValue: false });

    await expect(prompter.select({
      message: "选择模板",
      options: [
        { value: "a", label: "A", disabled: true },
        { value: "b", label: "B", hint: "hint-b" },
      ],
      initialValue: "a",
      fallbackPrompt: "fallback",
      parseFallback: v => v,
    })).resolves.toBe("b");
    expect(calls.select[0]?.initialValue).toBeUndefined();

    await expect(prompter.multiselect({
      message: "选择插件",
      options: [
        { value: "1", label: "one" },
        { value: "2", label: "two" },
        { value: "3", label: "three", disabled: true },
      ],
      initialValues: ["1", "3"],
      required: true,
      fallbackPrompt: "fallback",
      parseFallback: v => v.split(","),
    })).resolves.toEqual(["1", "2"]);
    expect(calls.multiselect[0]).toMatchObject({ initialValues: ["1"], required: true });
  });

  it("throws the localized cancel message when clack returns a cancel symbol", async () => {
    const { adapter } = createStubAdapter({ select: [cancelSymbol] });
    const prompter = createScaffoldPrompter({
      messages: enUS.scaffold,
      interactive: true,
      adapter,
    });
    await expect(prompter.select({
      message: "Pick one",
      options: [{ value: "x", label: "X" }],
      fallbackPrompt: "fallback",
      parseFallback: v => v,
    })).rejects.toThrow(enUS.scaffold.pluginOperationCancelled);
  });

  it("uses clack intro, spinner, version note, and confirm in za38 backend upgrade when interactive", async () => {
    const { adapter, calls } = createStubAdapter({ confirm: [false] });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    const runUpgrade = vi.fn(async () => {});
    await runBackendUpgradeCLI(["upgrade"], {
      inspectPython: async () => ({
        status: "ready",
        installation: { command: "python3", args: [], version: [3, 12, 0], executable: "/usr/bin/python3" },
      }),
      probePackage: async () => ({ status: "ready", version: "0.1.8" }),
      probeLatest: async () => "0.1.9",
      runUpgrade,
      prompter,
    });
    expect(calls.intro).toEqual([zhCN.scaffold.backendUpgradeIntro]);
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.backendUpgradeChecking}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.backendUpgradeChecked}`);
    expect(calls.note).toHaveLength(1);
    expect(calls.note[0]?.title).toBe(zhCN.scaffold.backendUpgradeInfoTitle);
    expect(calls.note[0]?.message).toContain("0.1.8");
    expect(calls.note[0]?.message).toContain("0.1.9");
    expect(calls.confirm).toHaveLength(1);
    expect(calls.confirm[0]).toMatchObject({ message: "确认升级？", initialValue: true });
    expect(runUpgrade).not.toHaveBeenCalled();
    expect(calls.info).toContain(zhCN.scaffold.backendUpgradeCancelled);
  });

  it("uses clack select and multiselect in za38 plugin pack and re-prompts when all plugins are marked optional", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-pack-"));
    tempDirs.push(root);
    const packagingDir = path.join(root, ".za38", "packaging");
    await mkdir(packagingDir, { recursive: true });
    await writeFile(path.join(packagingDir, "acme.demo.json"), JSON.stringify({
      id: "acme.demo",
      name: "Demo",
      version: "1.0.0",
      publisher: { id: "acme", name: "Acme" },
      frontend: {
        project: ".",
        plugins: [{ id: "alpha", required: true }, { id: "beta", required: false }],
        observed: { alpha: { name: "Alpha", placed: true }, beta: { name: "Beta", placed: true } },
      },
    }));
    vi.mocked(listBusinessPlugins).mockResolvedValue([
      { pluginId: "alpha", name: "Alpha", status: "enabled", version: "1.0.0" },
      { pluginId: "project-workspace", name: "Project Workspace", status: "enabled", version: "0.0.1" },
      { pluginId: "beta", name: "Beta", status: "enabled", version: "1.0.0" },
    ]);

    const output: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      output.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    });

    const { adapter, calls } = createStubAdapter({
      select: ["acme.demo.json", "1", "edit"],
      multiselect: [
        ["1", "2"],
        ["1", "2"], // invalid: all optional -> should warn and re-prompt
        ["2"],
      ],
      text: ["acme.demo", "Demo", "1.0.1", "Acme"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });

    const selected = await choosePackage(root, async () => root, prompter, zhCN.scaffold);
    expect(calls.multiselect[0]?.options.map(option => option.label)).toEqual(["alpha (Alpha)", "beta (Beta)"]);
    expect(selected.value.id).toBe("acme.demo");
    expect(selected.value.version).toBe("1.0.1");
    expect(selected.value.frontend?.plugins).toEqual([
      { id: "alpha", required: true },
      { id: "beta", required: false },
    ]);
    expect(calls.select[0]?.message).toBe(zhCN.scaffold.pluginDefinitionSelect);
    expect(calls.select[0]?.options.map(option => option.label)).toEqual(["acme.demo", zhCN.scaffold.pluginDefinitionNew]);
    expect(calls.multiselect[0]?.initialValues).toEqual(["1", "2"]);
    expect(calls.multiselect).toHaveLength(3);
    expect(calls.warn).toContain(zhCN.scaffold.pluginOptionalAllError);
    // Validate inline ID check rejects invalid IDs and accepts valid ones
    const idValidate = calls.text[0]?.validate;
    expect(typeof idValidate).toBe("function");
    if (typeof idValidate === "function") {
      expect(idValidate("bad_id")).toBe(zhCN.scaffold.pluginBusinessIdInvalid);
      expect(idValidate("za38.demo")).toBeUndefined();
    }
  });

  it("reports no pack candidates when the platform workspace demo is the only plugin", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-demo-"));
    tempDirs.push(root);
    vi.mocked(listBusinessPlugins).mockResolvedValue([
      { pluginId: "project-workspace", name: "Project Workspace", status: "enabled", version: "0.0.1" },
    ]);
    const { adapter, calls } = createStubAdapter({ select: ["1"] });
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
    await expect(choosePackage(root, async () => root, prompter, zhCN.scaffold))
      .rejects.toThrow("BUSINESS_PLUGIN_NO_CANDIDATES");
    expect(calls.multiselect).toHaveLength(0);
  });

  it("allows skipping non-essential package metadata and hints where to edit later", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-skip-"));
    tempDirs.push(root);
    vi.mocked(listBusinessPlugins).mockResolvedValue([
      { pluginId: "alpha", name: "Alpha Panel", status: "enabled", version: "2.1.0" },
    ]);
    const { adapter, calls } = createStubAdapter({
      select: ["1", "skip"],
      multiselect: [["1"]],
      text: ["za38.alpha"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    const selected = await choosePackage(root, async () => root, prompter, zhCN.scaffold);
    expect(selected.value).toMatchObject({
      id: "za38.alpha",
      name: "Alpha Panel",
      version: "2.1.0",
      publisher: { id: "za38", name: "za38" },
    });
    expect(calls.text).toHaveLength(1);
    expect(calls.text[0]?.placeholder).toBe("za38.alpha");
    expect(calls.info.join("\n")).toContain(".za38/packaging/za38.alpha.json");
    expect(calls.info.join("\n")).toContain("plugin.json");
  });

  it("uses clack intro, validated text, descriptive selects, spinner and summary card in za38 create", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-create-"));
    tempDirs.push(parent);
    const targetDir = path.join(parent, "demo-app");

    const { adapter, calls } = createStubAdapter({
      text: [path.join(parent, "missing", "app"), targetDir],
      select: ["1", "platform"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    const errors = retryInvalidText(adapter);
    await runCreateCLI(["--no-install"], { prompter });
    expect(errors).toEqual([expect.stringContaining("父目录")]);
    expect(calls.intro).toEqual([zhCN.scaffold.createIntro]);
    expect(calls.text[0]?.message).toBe("新工程目录");
    expect(calls.text[0]?.placeholder).toBe("my-app");
    const validateDir = calls.text[0]?.validate;
    expect(typeof validateDir).toBe("function");
    if (typeof validateDir === "function") {
      expect(validateDir("")).toBe(zhCN.scaffold.directoryRequired);
      expect(validateDir(parent)).toContain("目录已存在");
    }
    expect(calls.select[0]?.message).toBe(zhCN.scaffold.contentPromptSelect);
    expect(calls.select[0]?.options.every(option => typeof option.hint === "string" && option.hint.length > 0)).toBe(true);
    expect(calls.select[1]?.message).toBe(zhCN.scaffold.templatePromptSelect);
    expect(calls.select[1]?.options[0]?.value).toBe("platform");
    expect(calls.select[1]?.options[0]?.hint).toBe(zhCN.scaffold.templatePlatformHint);
    expect(calls.spinnerEvents.some(event => event.startsWith("start:正在创建："))).toBe(true);
    expect(calls.spinnerEvents.some(event => event.startsWith("stop:已创建："))).toBe(true);
    expect(calls.info).toContain(zhCN.scaffold.installSkipped);
    const summaryNote = calls.note.find(item => item.title === zhCN.scaffold.createSummaryTitle);
    expect(summaryNote?.message).toContain(targetDir);
    expect(summaryNote?.message).toContain("pnpm install");
    expect(summaryNote?.message).toContain("pnpm dev");
    expect(summaryNote?.message).toContain(zhCN.scaffold.createSummaryCreatorTitle);
    expect(summaryNote?.message).toContain("pnpm dev:creator");
    expect(calls.outro).toEqual([zhCN.scaffold.createOutro]);
  });

  it("renders a grouped backend environment card with spinner in za38 create interactive mode", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-create-backend-"));
    tempDirs.push(parent);
    const targetDir = path.join(parent, "backend-app");
    const missingPython = path.join(parent, "missing-python");

    const { adapter, calls } = createStubAdapter({
      text: [targetDir],
      select: ["2"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await expect(runCreateCLI(["--python", missingPython], { prompter })).rejects.toThrow("后端环境");
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.checkingEnvironment}`);
    expect(calls.spinnerEvents).toContain(`error:${zhCN.scaffold.backendEnvironmentFailed}`);
    const envNote = calls.note.find(item => item.title === zhCN.scaffold.backendEnvironmentTitle);
    expect(envNote?.message).toContain("指定的解释器");
    expect(envNote?.message).toContain("\n\n");
    expect(envNote?.message).toContain("后端包名：");
  });

  it("omits the redundant backend creation command from the interactive ready environment card", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-create-backend-ready-"));
    tempDirs.push(parent);
    const targetDir = path.join(parent, "backend-app");

    const { adapter, calls } = createStubAdapter({
      text: [targetDir],
      select: ["2"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await expect(runCreateCLI(["--no-install"], {
      prompter,
      probeLatest: async () => undefined,
      inspectEnvironment: async () => ({
        python: {
          status: "ready",
          installation: {
            command: "python",
            args: [],
            version: [3, 12, 4],
            executable: path.join(parent, "missing-python-exec"),
          },
        },
        packageStatus: "ready",
        packageVersion: "0.1.15",
        tool: {
          packageName: "za38-02-agent-core-cli",
          installCommand: "python -m pip install za38-02-agent-core-cli",
          upgradeCommand: "python -m pip install --upgrade za38-02-agent-core-cli",
          createCommand: "python -m za38_02_agent_core_cli init",
        },
        ready: true,
      }),
    })).rejects.toThrow("后端工程创建失败");
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.backendEnvironmentReady}`);
    const envNote = calls.note.find(item => item.title === zhCN.scaffold.backendEnvironmentTitle);
    expect(envNote?.message).toContain("Python 3.12.4");
    expect(envNote?.message).toContain("已在当前 Python 环境中找到后端脚手架包 0.1.15");
    expect(envNote?.message).not.toContain("后端创建命令");
    expect(envNote?.message).not.toContain("za38_02_agent_core_cli init");
  });

  it("retries backend metadata fields in place without losing accepted dependencies", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 源目录 "));
    tempDirs.push(root);
    await mkdir(path.join(root, "tool"));
    const { adapter, calls } = createStubAdapter({
      select: ["."],
      text: ["", "crm plugin", "crm", "1.2", "01.2.0", "1.2.0", "a>=1", "--bad", "requests ()", "requests (=1.0)", "requests (>=2.28)", "b[extra]>=2", "-"],
    });
    const errors = retryInvalidText(adapter);
    const messages = zhCN.scaffold;
    const ask = createScaffoldPrompter({ messages, interactive: true, adapter });
    const result = await resolveBackendSource(root, { project: "." }, { ask, messages });
    expect(errors).toEqual(["后端插件名", "crm-plugin", "1.2.0", "X.Y.Z", "Python", "Python", "Python"].map(s => expect.stringContaining(s)));
    expect(calls.select).toHaveLength(1);
    expect(result.options).toMatchObject({ name: "crm", version: "1.2.0", dependencies: ["a>=1", "requests (>=2.28)", "b[extra]>=2"] });
  });

  it("allows manifest defaults, saved dependencies and the stop marker", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 manifest "));
    tempDirs.push(root);
    await writeFile(path.join(root, "plugin.yaml"), "name: crm");
    const answers = ["1", "", "", "", "-"];
    const result = await resolveBackendSource(root, { project: ".", dependencies: ["a>=1", "b"] }, {
      messages: enUS.scaffold, ask: async (_, initial) => answers.shift() || initial || "",
    });
    expect(result.options.name).toBeUndefined();
    expect(result.options.version).toBeUndefined();
    expect(result.options.dependencies).toEqual(["a>=1"]);
  });

  it("stops piped backend metadata at an empty name when the directory basename is invalid even with a saved name", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 源目录 "));
    tempDirs.push(root);
    await mkdir(path.join(root, "tool"));
    const answers = ["1", "", "unread"];
    await expect(resolveBackendSource(root, { project: ".", source: ".", name: "crm" }, {
      messages: enUS.scaffold, ask: async () => answers.shift() ?? "",
    })).rejects.toThrow(/BUSINESS_PLUGIN_BACKEND_SOURCE/u);
    expect(answers).toEqual(["unread"]);
  });

  it.each([
    [["bad name"], "--backend-name"],
    [["crm", "1.2"], "--backend-version"],
    [["crm", "1.2.0", "--bad"], "--backend-dependency"],
  ] as const)("stops at the first invalid piped backend field in %j", async (fields, flag) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 piped "));
    tempDirs.push(root);
    const answers: string[] = ["2", "2", ".", ".", ...fields, "unread"];
    const ask = wrapAskPrompter(async () => answers.shift() ?? "");
    await expect(runPluginCLI(["pack", "--locale", "en-US"], { root, prompter: ask }))
      .rejects.toThrow(new RegExp(flag + ".*BUSINESS_PLUGIN_BACKEND_SOURCE", "u"));
    expect(answers).toEqual(["unread"]);
  });

  it("validates frontend fields in place and only plans the corrected values", async () => {
    const { adapter, calls } = createStubAdapter({
      text: ["demoPlugin1", "composer", "crm-card", "demo-plugin1", "bad package", "@team/widgets/sub", "my-widget", "MyWidget"],
      select: ["action", "npm"], confirm: [false],
    });
    const errors = retryInvalidText(adapter);
    const plan = vi.mocked(planBusinessPluginCreation);
    plan.mockClear();
    const apply = vi.fn(async () => {});
    plan.mockResolvedValue({ target: "src/agent-ui/plugins/demo-plugin1", afterPluginId: undefined, apply });
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
    await createPlugin(os.tmpdir(), undefined, {}, prompter, zhCN.scaffold, new AbortController().signal);
    expect(errors).toEqual(["demo-plugin1", "官方", "crm-card-3", "npm", "具名导出"].map(s => expect.stringContaining(s)));
    expect(calls.select).toHaveLength(2);
    expect(plan).toHaveBeenCalledExactlyOnceWith(os.tmpdir(), {
      pluginId: "demo-plugin1", template: "action", npm: "@team/widgets/sub", member: "MyWidget",
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("rejects invalid IDs before reading the next piped answer", async () => {
    for (const id of ["", "demoPlugin1", "-demo", "demo-", "demo_1", "a".repeat(101), "C:\\demo", "../demo"]) {
      const ask = vi.fn(async () => id);
      await expect(runPluginCLI(["create", "frontend", "--locale", "en-US"], { root: os.tmpdir(), prompter: wrapAskPrompter(ask) }))
        .rejects.toThrow(/plugin ID/iu);
      expect(ask).toHaveBeenCalledOnce();
    }
  });

  it("stops piped backend metadata at an empty name when the directory basename is invalid even with a saved name", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 源目录 "));
    tempDirs.push(root);
    await mkdir(path.join(root, "tool"));
    const answers = ["1", "", "unread"];
    await expect(resolveBackendSource(root, { project: ".", source: ".", name: "crm" }, {
      messages: enUS.scaffold, ask: async () => answers.shift() ?? "",
    })).rejects.toThrow(/BUSINESS_PLUGIN_BACKEND_SOURCE/u);
    expect(answers).toEqual(["unread"]);
  });

  it.each([
    [["demoPlugin1"], "demo-plugin1"],
    [["composer"], "official"],
    [["crm-card"], "crm-card-3"],
    [["", "--template", "action"], "plugin ID"],
    [["demo", "--template", "other"], "--template"],
    [["demo", "--template", ""], "--template"],
    [["demo", "--template", "action", "--npm", ""], "--npm"],
    [["demo", "--template", "service", "--with-locales"], "--with-locales"],
    [["demo", "--template", "action", "--npm", "bad path", "--export", "Widget"], "--npm"],
    [["demo", "--template", "action", "--npm", "widgets", "--export", "not-valid"], "--export"],
    [["demo", "--template", "action", "--npm", "widgets"], "--export"],
    [["demo", "--template", "action", "--export", "Widget"], "--npm"],
  ] as const)("reports the invalid creation argument in %j before planning", async (args, hint) => {
    const plan = vi.mocked(planBusinessPluginCreation);
    plan.mockClear();
    const ask = vi.fn(async () => "");
    await expect(runPluginCLI(["create", "frontend", ...args, "--locale", "en-US"], {
      root: os.tmpdir(), prompter: wrapAskPrompter(ask),
    }))
      .rejects.toThrow(hint);
    expect(ask).not.toHaveBeenCalled();
    expect(plan).not.toHaveBeenCalled();
  });

  it("keeps a valid 100-character ID unchanged and disables service when locales are requested", async () => {
    const pluginId = "1" + "a".repeat(99);
    const { adapter, calls } = createStubAdapter({
      text: [pluginId], select: ["action", "local"], confirm: [false],
    });
    const plan = vi.mocked(planBusinessPluginCreation);
    plan.mockResolvedValue({ target: pluginId, afterPluginId: undefined, apply: vi.fn() });
    const prompter = createScaffoldPrompter({ messages: enUS.scaffold, interactive: true, adapter });
    await createPlugin(os.tmpdir(), undefined, { "with-locales": true }, prompter, enUS.scaffold, new AbortController().signal);
    expect(calls.select[0]?.options).toContainEqual(expect.objectContaining({ value: "service", disabled: true }));
    expect(plan).toHaveBeenLastCalledWith(os.tmpdir(), { pluginId, template: "action", withLocales: true });
  });

  it("uses local/npm source select in za38 plugin create frontend interactive mode", async () => {
    const apply = vi.fn(async () => {});
    vi.mocked(planBusinessPluginCreation).mockResolvedValue({
      target: "src/agent-ui/plugins/my-card",
      afterPluginId: undefined,
      apply,
    });
    const { adapter, calls } = createStubAdapter({
      text: ["my-card"],
      select: ["view", "local"],
      confirm: [true],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await createPlugin("/tmp/demo", undefined, {}, prompter, zhCN.scaffold, new AbortController().signal);
    expect(calls.intro).toEqual([zhCN.scaffold.pluginCreateIntro]);
    expect(calls.select.map(call => call.message)).toEqual([
      zhCN.scaffold.pluginTemplateSelect,
      zhCN.scaffold.pluginSourceSelect,
    ]);
    expect(calls.select[0]?.options[0]?.hint).toBe(zhCN.scaffold.pluginTemplateViewHint);
    expect(calls.text).toHaveLength(1);
    expect(apply).toHaveBeenCalledTimes(1);
    const previewNote = calls.note.find(item => item.title === zhCN.scaffold.pluginCreatePreviewTitle);
    expect(previewNote?.message).toContain("src/agent-ui/plugins/my-card/");
    expect(previewNote?.message).not.toContain("    ");
    const doneNote = calls.note.find(item => item.title === zhCN.scaffold.pluginCreateDoneTitle);
    expect(doneNote?.message).toContain("src/agent-ui/plugins/my-card/");
    expect(doneNote?.message).toContain("src/agent-ui/plugins/registry.generated.ts");
    expect(doneNote?.message).toContain("src/agent-ui/app-ui.json");
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinCreating}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinCreatingDone}`);
    expect(calls.outro).toEqual([zhCN.scaffold.pluginCreateOutro]);
  });

  it("retries only the manual backend source and accepts Windows relative separators", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 源目录 "));
    tempDirs.push(root);
    await mkdir(path.join(root, "agents", "客户 查询", "tool"), { recursive: true });
    await symlink(path.join(root, "agents"), path.join(root, "alias"), process.platform === "win32" ? "junction" : "dir");
    const { adapter, calls } = createStubAdapter({
      select: ["__custom__"],
      text: ["C:\\work\\agent", "..\\other", "alias/客户 查询", "missing", "agents\\客户 查询", "crm", "", ""],
    });
    const errors = retryInvalidText(adapter);
    const messages = enUS.scaffold;
    const ask = createScaffoldPrompter({ messages, interactive: true, adapter });
    const result = await resolveBackendSource(root, { project: "." }, { ask, messages });
    expect(errors).toHaveLength(4);
    expect(errors[0]).toMatch(/relative/u);
    expect(errors[2]).toMatch(/link|junction/u);
    expect(errors[3]).toMatch(/director/u);
    expect(calls.select).toHaveLength(1);
    expect(result.options.source).toBe("agents/客户 查询");
  });

  it("corrects the backend archive, release and output before confirmation and keeps the chosen directory", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 ZIP "));
    tempDirs.push(root);
    const dist = path.join(root, "输出 目录");
    await mkdir(dist);
    const zip = zipSync({ "plugin.yaml": strToU8("name: crm") });
    await writeFile(path.join(root, "wrong.txt"), zip);
    await writeFile(path.join(root, "bad.zip"), "not a zip");
    await writeFile(path.join(root, "agent.ZIP"), zip);
    await writeFile(path.join(root, "demo.crm-1.0.0.zip"), "keep");
    await writeFile(path.join(dist, "busy.zip"), "other");
    const { adapter, calls } = createStubAdapter({
      select: ["2", "1", "edit", "out", "version"],
      text: ["wrong.txt", "bad.zip", "agent.ZIP", "demo.crm", "CRM", "2026/12", "1.0.0", "Team",
        "missing/new.zip", "not-zip.txt", path.join(dist, "busy.zip"), "1.0.1"],
      confirm: [true, false],
    });
    const errors = retryInvalidText(adapter);
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
    await runPluginCLI(["pack"], { root, prompter });
    expect(errors).toEqual([".zip", "版本", "父目录", "ZIP"].map(s => expect.stringContaining(s)));
    expect(calls.warn.join(" ")).toContain("bad.zip");
    expect(calls.warn.join(" ")).not.toContain("--backend-archive");
    expect(calls.confirm).toHaveLength(2);
    expect(calls.note[0]?.message).toContain(path.join(dist, "demo.crm-1.0.1.zip"));
    expect(await readFile(path.join(root, "demo.crm-1.0.0.zip"), "utf8")).toBe("keep");
    expect(await readFile(path.join(dist, "busy.zip"), "utf8")).toBe("other");
    const published = unzipSync(await readFile(path.join(dist, "demo.crm-1.0.1.zip")));
    expect(published["backend/agent.ZIP"]).toEqual(zip);
  });

  it("keeps explicit output paths independent of release labels and preserves their directory on a bump", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 out "));
    tempDirs.push(root);
    await mkdir(path.join(root, "dist"));
    await writeFile(path.join(root, "agent.zip"), zipSync({}));
    await writeFile(path.join(root, "dist", "previous.zip"), "existing");
    const { adapter, calls } = createStubAdapter({
      select: ["2", "1", "edit", "version"],
      text: ["agent.zip", "demo.crm", "CRM", "2026/12", "Team", "1.1.0"],
      confirm: [false],
    });
    const errors = retryInvalidText(adapter);
    const prompter = createScaffoldPrompter({ messages: enUS.scaffold, interactive: true, adapter });
    await runPluginCLI(["pack", "--out", "dist/previous.zip"], { root, prompter });
    expect(errors).toEqual([]);
    expect(calls.note[0]?.message).toContain(path.join(root, "dist", "demo.crm-1.1.0.zip"));
  });

  it("stops piped pack input before metadata on invalid files and localizes missing install input", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38 piped "));
    tempDirs.push(root);
    await writeFile(path.join(root, "bad.zip"), "damaged");
    const answers = ["2", "1", "bad.zip", "unread"];
    const prompter = wrapAskPrompter(async () => answers.shift() ?? "");
    await expect(runPluginCLI(["pack"], { root, prompter })).rejects.toThrow(/bad\.zip.*INVALID_BACKEND/u);
    expect(answers).toEqual(["unread"]);
    await expect(runPluginCLI(["install", "missing.zip", "--locale", "en-US"], { root, prompter }))
      .rejects.toThrow(/missing\.zip.*INVALID_ZIP/u);
    await expect(runPluginCLI(["install", "."], { root, prompter })).rejects.toThrow(/文件.*INVALID_ZIP/u);
  });

  it("handles existing output ZIP interactively during za38 plugin pack by bumping version and shows spinner/note", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-conflict-"));
    tempDirs.push(root);
    await writeFile(path.join(root, "agent.zip"), Buffer.from("PK\x05\x06" + "\0".repeat(18)));
    await writeFile(path.join(root, "za38.demo-1.0.0.zip"), Buffer.from("existing"));

    const { adapter, calls } = createStubAdapter({
      select: ["2", "1", "skip", "version"],
      text: ["agent.zip", "za38.demo", "1.0.1"],
      confirm: [true, false],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await runPluginCLI(["pack"], { root, prompter });
    expect(calls.intro).toEqual([zhCN.scaffold.pluginPackIntro]);
    expect(calls.warn.join("\n")).toContain("za38.demo-1.0.0.zip");
    expect(calls.select.some(call => call.message === zhCN.scaffold.pluginOutputExistsSelect)).toBe(true);
    expect(calls.note).toHaveLength(1);
    expect(calls.note[0]?.title).toBe(zhCN.scaffold.pluginPackPreviewTitle);
    expect(calls.note[0]?.message).toContain("za38.demo-1.0.1.zip");
    expect(calls.note[0]?.message).not.toContain("∅");
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinPacking}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinPackingDone}`);
    expect(calls.success.join("\n")).toContain("za38.demo-1.0.1.zip");
    expect(calls.outro).toEqual([zhCN.scaffold.pluginPackOutro]);
  });

  it("asks positively whether to activate plugins during za38 plugin install and renders install preview note", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-install-"));
    tempDirs.push(root);
    const zipPath = path.join(root, "za38.demo-1.0.0.zip");
    await writeFile(zipPath, zipSync({
      "plugin.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        id: "za38.demo",
        name: "Demo",
        version: "1.0.0",
        publisher: { id: "za38", name: "za38" },
        frontend: { manifest: "frontend/manifest.json" },
      })),
      "frontend/manifest.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        plugins: [{ id: "demo-card", path: "plugins/demo-card", required: true }],
        composition: "composition.json",
        dependencies: "dependencies.json",
      })),
      "frontend/composition.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        instances: [{ key: "demo-card", pluginId: "demo-card", placement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } }],
      })),
      "frontend/dependencies.json": strToU8(JSON.stringify({ dependencies: [] })),
      "frontend/plugins/demo-card/manifest.json": strToU8(JSON.stringify({ id: "demo-card", name: "Demo Card", version: "1.0.0" })),
    }));

    const plannedSources: unknown[] = [];
    vi.mocked(planBusinessBundleInstall).mockImplementation(async (_project, _id, sources) => {
      plannedSources.push(...sources);
      return {
        layout: "src/agent-ui/app-ui.json",
        changes: true,
        initial: {},
        items: [{
          pluginId: "demo-card",
          target: "src/agent-ui/plugins/demo-card",
          layoutStatus: "unplaced",
          files: [],
          resources: [],
          dependencies: [],
          provides: [],
          inject: [],
          preserve: false,
          instances: 0,
          disabled: 0,
        }],
        npm: { manager: "pnpm", packages: [], changes: false },
        mappings: new Map(),
        checkPreview: async () => {},
        apply: async () => [],
      } as unknown as Awaited<ReturnType<typeof planBusinessBundleInstall>>;
    });

    const { adapter, calls } = createStubAdapter({
      // Answer "No" to "安装后是否立即激活插件？" -> sets placement to none and skips placement adjustment; then cancel install confirm
      confirm: [false, false],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await runPluginCLI(["install", zipPath], { root, prompter });
    expect(calls.confirm[0]).toMatchObject({
      message: "安装后是否立即激活插件（自动写入页面布局）？",
      initialValue: true,
    });
    expect(calls.select).toHaveLength(0);
    expect(plannedSources[0]).toMatchObject({ pluginId: "demo-card", placement: { type: "none" } });
    expect(calls.note).toHaveLength(1);
    expect(calls.note[0]?.title).toBe(zhCN.scaffold.pluginInstallPreviewTitle);
    expect(calls.note[0]?.message).toContain(`${zhCN.scaffold.pluginBusinessIdLabel}：za38.demo`);
    expect(calls.note[0]?.message).toContain(zhCN.scaffold.pluginSectionFrontend);
    expect(calls.note[0]?.message).toContain(`${zhCN.scaffold.pluginFrontendTarget}：`);
    expect(calls.note[0]?.message).not.toContain("    ");
    expect(calls.info).toContain(zhCN.scaffold.pluginCancelled);
  });

  it("renders distinct frontend and backend sections in install preview and post-install summary card", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-install-both-"));
    tempDirs.push(root);
    await mkdir(path.join(root, ".agent-ui"), { recursive: true });
    await mkdir(path.join(root, "frontend"), { recursive: true });
    await mkdir(path.join(root, "backend"), { recursive: true });
    await writeFile(path.join(root, ".agent-ui", "workspace.json"), JSON.stringify({
      schemaVersion: 1,
      frontend: { directory: "frontend" },
      backend: { directory: "backend" },
    }));

    const backendBytes = zipSync({ "plugin.yaml": strToU8("name: crm\nversion: 0.1.0\n") });
    const zipPath = path.join(root, "za38.full-1.0.0.zip");
    await writeFile(zipPath, zipSync({
      "plugin.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        id: "za38.full",
        name: "Full Demo",
        version: "1.0.0",
        publisher: { id: "za38", name: "za38" },
        frontend: { manifest: "frontend/manifest.json" },
        backend: { archive: "backend/crm.zip" },
      })),
      "frontend/manifest.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        plugins: [{ id: "demo-card", path: "plugins/demo-card", required: true }],
        composition: "composition.json",
        dependencies: "dependencies.json",
      })),
      "frontend/composition.json": strToU8(JSON.stringify({
        schemaVersion: 1,
        instances: [{ key: "demo-card", pluginId: "demo-card", placement: { type: "plugin_slot", parentPluginId: "composer", slot: "leadingActions" } }],
      })),
      "frontend/dependencies.json": strToU8(JSON.stringify({ dependencies: [] })),
      "frontend/plugins/demo-card/manifest.json": strToU8(JSON.stringify({ id: "demo-card", name: "Demo Card", version: "1.0.0" })),
      "backend/crm.zip": backendBytes,
    }));

    vi.mocked(businessProjectState).mockResolvedValue({
      outputs: {},
      journal: null,
    } as Awaited<ReturnType<typeof businessProjectState>>);
    vi.mocked(planBusinessBundleInstall).mockResolvedValue({
      layout: "src/agent-ui/app-ui.json",
      changes: true,
      initial: {},
      items: [{
        pluginId: "demo-card",
        target: "src/agent-ui/plugins/demo-card",
        layoutStatus: "placed",
        files: [],
        resources: [],
        dependencies: [],
        provides: [],
        inject: [],
        preserve: false,
        instances: 1,
        disabled: 0,
      }],
      npm: { manager: "pnpm", packages: [], changes: false },
      mappings: new Map(),
      checkPreview: async () => {},
      apply: async () => [],
      placementSlots: async () => [],
    } as unknown as Awaited<ReturnType<typeof planBusinessBundleInstall>>);

    const stdoutChunks: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      stdoutChunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    });

    const { adapter, calls } = createStubAdapter({
      // confirm[0]: activate frontend plugins -> true; confirm[1]: confirm install -> true
      confirm: [true, true],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });

    await runPluginCLI(["install", zipPath], {
      root,
      prompter,
      inspectPython: async () => ({
        status: "ready",
        installation: { command: "python", executable: "/usr/bin/python3", args: [], version: [3, 12, 4] },
      }),
      probePackage: async () => ({ status: "ready", version: "0.1.15" }),
      execute: async (_python, args, cwd) => backendReply(args, cwd),
    });

    // No raw stdout backend report should leak into interactive Clack output.
    expect(stdoutChunks.join("")).toBe("");

    // Distinct backend and frontend spinners should run for planning and applying.
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinPlanBackend}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinPlanBackendDone}`);
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinPlanFrontend}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinPlanFrontendDone}`);
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinApplyBackend}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinApplyBackendDone}`);
    expect(calls.spinnerEvents).toContain(`start:${zhCN.scaffold.pluginSpinApplyFrontend}`);
    expect(calls.spinnerEvents).toContain(`stop:${zhCN.scaffold.pluginSpinApplyFrontendDone}`);

    // Card 1: Install preview with separated frontend and backend sections.
    expect(calls.note).toHaveLength(2);
    const previewNote = calls.note[0]!;
    expect(previewNote.title).toBe(zhCN.scaffold.pluginInstallPreviewTitle);
    const previewMsg = previewNote.message ?? "";
    expect(previewMsg).toContain(zhCN.scaffold.pluginSectionFrontend);
    expect(previewMsg).toContain(zhCN.scaffold.pluginSectionBackend);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginFrontendTarget}：${path.join(root, "frontend")}`);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendTarget}：${path.join(root, "backend")}`);
    expect(previewMsg).toContain("• demo-card（");
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendPluginLabel}：crm v0.1.0`);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendInstallPathLabel}：`);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendArchiveInfoLabel}：2 个文件 · 230 B · SHA-256 `);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendInstalled}：${zhCN.scaffold.pluginNone}`);
    expect(previewMsg).toContain(`${zhCN.scaffold.pluginBackendPythonCliLabel}：/usr/bin/python3`);
    expect(previewMsg).toContain(`⚠ ${zhCN.scaffold.pluginBackendMissing}：requests>=2.28`);
    expect(previewMsg).not.toContain("    ");

    // Card 2: Post-install summary with clear next steps for both frontend and backend.
    const summaryNote = calls.note[1]!;
    expect(summaryNote.title).toBe(zhCN.scaffold.pluginInstallSummaryTitle);
    const summaryMsg = summaryNote.message ?? "";
    expect(summaryMsg).toContain("Full Demo v1.0.0（za38.full）");
    expect(summaryMsg).toContain(zhCN.scaffold.pluginSectionFrontend);
    expect(summaryMsg).toContain(zhCN.scaffold.pluginSectionBackend);
    expect(summaryMsg).toContain(path.join(root, "frontend"));
    expect(summaryMsg).toContain("demo-card");
    expect(summaryMsg).toContain("cd frontend");
    expect(summaryMsg).toContain("pnpm dev");
    expect(summaryMsg).toContain(path.join(root, "backend"));
    expect(summaryMsg).toContain("crm v0.1.0 → ");
    expect(summaryMsg).toContain(`⚠ ${zhCN.scaffold.pluginBackendMissingEnv}：CRM_KEY`);
    expect(summaryMsg).toContain("cd backend");
    expect(summaryMsg).toContain("uv sync");
    expect(summaryMsg).toContain("uv run python main.py");
    expect(calls.outro).toEqual([zhCN.scaffold.pluginInstallOutro]);
  });

  it("auto-uses workspace backend directory in interactive pack without asking mode or path", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-backend-auto-"));
    tempDirs.push(root);
    await mkdir(path.join(root, "backend/personal_agent/tool"), { recursive: true });
    vi.mocked(listBusinessPlugins).mockResolvedValue([
      { pluginId: "alpha", name: "Alpha", status: "enabled", version: "1.0.0" },
    ]);

    const { adapter, calls } = createStubAdapter({
      // scope: both ("3"), backend source: "personal_agent", backend meta: "skip", business meta: "skip"
      select: ["3", "personal_agent", "skip", "skip"],
      multiselect: [["1"]],
      text: ["za38.alpha"],
    });
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });

    const selected = await choosePackage(root, async () => path.join(root, "frontend"), prompter, zhCN.scaffold, "backend");
    expect(selected.value.backend).toEqual({
      project: "backend",
      source: "personal_agent",
      name: "personal_agent",
      version: "0.1.0",
      dependencies: [],
    });
    expect(calls.select.map(item => item.message)).not.toContain(zhCN.scaffold.pluginBackendModeSelect);
    expect(calls.select.map(item => item.message)).toContain(zhCN.scaffold.pluginBackendSourceSelect);
    expect(calls.text).toHaveLength(1);
    expect(calls.text[0]?.message).toBe(zhCN.scaffold.pluginBusinessId);
    expect(calls.info.some(msg => msg.includes("./backend") && msg.includes("--backend-archive"))).toBe(true);
  });

  it("defaults to local backend project and shows mode-specific path prompts when no workspace backend exists", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-backend-manual-"));
    tempDirs.push(root);
    await mkdir(path.join(root, "custom-backend/crm/tool"), { recursive: true });
    await writeFile(path.join(root, "prebuilt.zip"), zipSync({ "plugin.yaml": strToU8("name: crm") }));

    // Case 1: choose local backend project ("2")
    const projectStub = createStubAdapter({
      // scope: backend only ("2"), backend mode: project ("2"), backend source: "crm", backend meta: "skip", business meta: "skip"
      select: ["2", "2", "crm", "skip", "skip"],
      text: ["./custom-backend", "za38.crm"],
    });
    const projectPrompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter: projectStub.adapter });
    const projectSelected = await choosePackage(root, async () => root, projectPrompter, zhCN.scaffold);
    expect(projectSelected.value.backend).toMatchObject({ project: "custom-backend", source: "crm" });
    const modePrompt = projectStub.calls.select[1];
    expect(modePrompt?.message).toBe(zhCN.scaffold.pluginBackendModeSelect);
    expect(modePrompt?.initialValue).toBe("2");
    expect(modePrompt?.options[0]?.value).toBe("2");
    expect(modePrompt?.options[1]?.value).toBe("1");
    expect(projectStub.calls.text[0]?.message).toBe(zhCN.scaffold.pluginBackendProjectPath);
    expect(projectStub.calls.text[0]?.message).not.toContain("或");

    // Case 2: choose existing backend ZIP ("1")
    const archiveStub = createStubAdapter({
      // scope: backend only ("2"), backend mode: archive ("1"), business meta: "skip"
      select: ["2", "1", "skip"],
      text: ["./prebuilt.zip", "za38.prebuilt"],
    });
    const archivePrompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter: archiveStub.adapter });
    const archiveSelected = await choosePackage(root, async () => root, archivePrompter, zhCN.scaffold);
    expect(archiveSelected.value.backend).toEqual({ archive: "prebuilt.zip" });
    expect(archiveStub.calls.text[0]?.message).toBe(zhCN.scaffold.pluginBackendArchivePath);
    expect(archiveStub.calls.text[0]?.message).not.toContain("或");
  });

  it("keeps saved archive mode when resuming a packaging definition even if workspace backend exists", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "za38-prompts-backend-saved-archive-"));
    tempDirs.push(root);
    await mkdir(path.join(root, "backend/personal_agent/tool"), { recursive: true });
    await mkdir(path.join(root, ".za38/packaging"), { recursive: true });
    await writeFile(path.join(root, "prebuilt.zip"), zipSync({ "plugin.yaml": strToU8("name: crm") }));
    await writeFile(path.join(root, ".za38/packaging/za38.prebuilt.json"), JSON.stringify({
      id: "za38.prebuilt",
      name: "Prebuilt",
      version: "1.0.0",
      publisher: { id: "za38", name: "za38" },
      backend: { archive: "prebuilt.zip" },
    }));

    const { adapter, calls } = createStubAdapter({
      // definition: za38.prebuilt.json, scope: backend only ("2"), backend mode: archive ("1"), business meta: "skip"
      select: ["za38.prebuilt.json", "2", "1", "skip"],
      text: ["prebuilt.zip", "za38.prebuilt"],
    });
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
    const selected = await choosePackage(root, async () => path.join(root, "frontend"), prompter, zhCN.scaffold, "backend");
    expect(selected.value.backend).toEqual({ archive: "prebuilt.zip" });
    const modePrompt = calls.select.find(item => item.message === zhCN.scaffold.pluginBackendModeSelect);
    expect(modePrompt?.initialValue).toBe("1");
    expect(calls.text[0]?.message).toBe(zhCN.scaffold.pluginBackendArchivePath);
  });

  it("scopes each prompt to a child AbortSignal so leaky adapters do not trigger MaxListenersExceededWarning", async () => {
    const warnings: Error[] = [];
    const onWarning = (warning: Error) => {
      warnings.push(warning);
    };
    process.on("warning", onWarning);
    try {
      const parent = new AbortController();
      let activeChildSignal: AbortSignal | undefined;
      const leakyAdapter: ClackAdapter = {
        text: (async opts => {
          // Mimic @clack/core@1.4.3 adding an abort listener without removing it on submit.
          opts.signal?.addEventListener("abort", () => {}, { once: true });
          activeChildSignal = opts.signal;
          return "ok";
        }) as ClackAdapter["text"],
        confirm: (async opts => {
          opts.signal?.addEventListener("abort", () => {}, { once: true });
          return true;
        }) as ClackAdapter["confirm"],
        select: (async opts => {
          opts.signal?.addEventListener("abort", () => {}, { once: true });
          return opts.options[0]?.value ?? "";
        }) as ClackAdapter["select"],
        multiselect: (async opts => {
          opts.signal?.addEventListener("abort", () => {}, { once: true });
          return [];
        }) as ClackAdapter["multiselect"],
        isCancel: ((value: unknown) => typeof value === "symbol") as ClackAdapter["isCancel"],
        spinner: opts => {
          opts?.signal?.addEventListener("abort", () => {}, { once: true });
          return { start() {}, stop() {}, error() {} };
        },
      };

      const prompter = createScaffoldPrompter({
        signal: parent.signal,
        messages: zhCN.scaffold,
        interactive: true,
        adapter: leakyAdapter,
      });

      for (let i = 0; i < 15; i += 1) {
        await prompter.text({ message: `step ${i}` });
        await prompter.select({
          message: `select ${i}`,
          options: [{ value: "a", label: "A" }],
          fallbackPrompt: "select",
          parseFallback: v => v,
        });
        await prompter.confirm({ message: `confirm ${i}` });
        const spin = prompter.spinner(`spin ${i}`);
        spin.stop();
      }

      // Let any scheduled Node process warnings flush.
      await new Promise(resolve => setImmediate(resolve));
      expect(warnings.filter(w => w.name === "MaxListenersExceededWarning")).toHaveLength(0);
      expect(activeChildSignal).toBeDefined();
      expect(activeChildSignal?.aborted).toBe(false);

      // Verify parent abort still propagates to an in-flight prompt's child signal.
      let inFlightSignal: AbortSignal | undefined;
      let release!: () => void;
      const abortAdapter: ClackAdapter = {
        ...leakyAdapter,
        text: (opts => new Promise<string | symbol>(resolve => {
          inFlightSignal = opts.signal;
          opts.signal?.addEventListener("abort", () => resolve(Symbol.for("cancel")), { once: true });
          release = () => resolve("done");
        })) as ClackAdapter["text"],
      };
      const abortPrompter = createScaffoldPrompter({
        signal: parent.signal,
        messages: zhCN.scaffold,
        interactive: true,
        adapter: abortAdapter,
      });
      const pending = abortPrompter.text({ message: "wait" });
      expect(inFlightSignal?.aborted).toBe(false);
      parent.abort();
      expect(inFlightSignal?.aborted).toBe(true);
      await expect(pending).rejects.toThrow(zhCN.scaffold.pluginOperationCancelled);
      release?.();
    } finally {
      process.off("warning", onWarning);
    }
  });
});

it("asks about standalone YST then defaults to the sidebar account and reports frontend-only setup", async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "YST 新建 "));
  tempDirs.push(parent);
  const target = path.join(parent, "工作台");
  const { adapter, calls } = createStubAdapter({ text: [target], select: ["1", "platform"], confirm: [true] });
  const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
  await runCreateCLI(["--no-install"], { prompter });
  expect(calls.confirm).toMatchObject([
    { message: "是否需要接入一事通登录？", initialValue: false },
    { message: zhCN.scaffold.ystAccount, initialValue: true },
  ]);
  expect(calls.info).toContain(zhCN.scaffold.ystBackendHint);
  expect(calls.info).toContain(zhCN.scaffold.installSkipped);
  const model = await readFile(path.join(target, "src/agent-ui/app-ui.json"), "utf8");
  expect(model.match(/"yst-login"/gu)).toHaveLength(1);
  expect(model.match(/"auth-account"/gu)).toHaveLength(1);
  expect(await readFile(path.join(target, "src/main.tsx"), "utf8")).toMatch(/^import ".+bootstrap-callback";/);
});

it.each(["platform", "assistant", "embedded"])("keeps %s unchanged when accepting creation defaults", async template => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "YST defaults "));
  tempDirs.push(parent);
  const target = path.join(parent, "app");
  const { adapter, calls } = createStubAdapter({});
  const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
  await runCreateCLI([target, "--template", template, "--frontend", "agent-ui", "--no-install"], { prompter });
  expect(calls.confirm).toHaveLength(template === "platform" ? 1 : 0);
  expect(calls.info).not.toContain(zhCN.scaffold.ystBackendHint);
  expect(await readFile(path.join(target, "src/agent-ui/app-ui.json"), "utf8")).not.toContain("yst-login");
});

it("cancels before creating either workspace when the account prompt is dismissed", async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "YST cancel "));
  tempDirs.push(parent);
  const target = path.join(parent, "both");
  const { adapter, calls } = createStubAdapter({ confirm: [true, cancelSymbol] });
  const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
  await expect(runCreateCLI([target, "--backend", "--template", "platform"], { prompter }))
    .rejects.toThrow(zhCN.scaffold.pluginOperationCancelled);
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  expect(calls.info).not.toContain(zhCN.scaffold.ystBackendHint);
});
