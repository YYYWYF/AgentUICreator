import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listBusinessPlugins, planBusinessBundleInstall, planBusinessPluginCreation } from "@za38.03/agent-ui-creator/project/dev";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runBackendUpgradeCLI } from "../src/scaffold/backend-upgrade.js";
import { runCreateCLI } from "../src/scaffold/create-cli.js";
import { createPlugin } from "../src/scaffold/plugin-authoring.js";
import { runPluginCLI } from "../src/scaffold/plugin-cli.js";
import { choosePackage } from "../src/scaffold/plugin-definition.js";
import { createScaffoldPrompter, wrapAskPrompter, type ClackAdapter } from "../src/scaffold/prompts.js";
import { enUS } from "../src/ui/i18n/en-US.js";
import { zhCN } from "../src/ui/i18n/zh-CN.js";

vi.mock("@za38.03/agent-ui-creator/project/dev", async importOriginal => ({
  ...await importOriginal<typeof import("@za38.03/agent-ui-creator/project/dev")>(),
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
      text: [targetDir],
      select: ["1", "platform"],
    });
    const prompter = createScaffoldPrompter({
      messages: zhCN.scaffold,
      interactive: true,
      adapter,
    });
    await runCreateCLI(["--no-install"], { prompter });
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

  it("validates frontend fields in place and only plans the corrected values", async () => {
    const { adapter, calls } = createStubAdapter({
      text: ["demoPlugin1", "demo-plugin1", "bad package", "@team/widgets/sub", "my-widget", "MyWidget"],
      select: ["action", "npm"], confirm: [false],
    });
    const errors: string[] = [];
    const read = adapter.text;
    adapter.text = async opts => {
      for (;;) {
        const next = await read(opts);
        if (typeof next !== "string") return next;
        const error = typeof opts.validate === "function" ? await opts.validate(next) : undefined;
        if (!error) return next;
        errors.push(String(error));
        if (errors.length > 3) throw new Error("Unexpected prompt retry");
      }
    };
    const plan = vi.mocked(planBusinessPluginCreation);
    plan.mockClear();
    const apply = vi.fn(async () => {});
    plan.mockResolvedValue({ target: "src/agent-ui/plugins/demo-plugin1", afterPluginId: undefined, apply });
    const prompter = createScaffoldPrompter({ messages: zhCN.scaffold, interactive: true, adapter });
    await createPlugin(os.tmpdir(), undefined, {}, prompter, zhCN.scaffold, new AbortController().signal);
    expect(errors).toEqual([expect.stringContaining("demo-plugin1"), expect.stringContaining("npm"), expect.stringContaining("具名导出")]);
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

  it.each([
    [["demoPlugin1"], "demo-plugin1"],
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
    expect(calls.note[0]?.message).not.toContain("    ");
    expect(calls.info).toContain(zhCN.scaffold.pluginCancelled);
  });
});
