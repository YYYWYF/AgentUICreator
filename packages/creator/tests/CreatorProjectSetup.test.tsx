// @vitest-environment jsdom

import path from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreatorProjectSetup, type CreatorSetupDraft, type CreatorSetupInfoState } from "../src/ui/setup/CreatorProjectSetup.js";
import { createEmptyCreatorSetupDraft, canInitializeCreatorProject } from "../src/ui/setup/creatorSetupState.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const infoState: CreatorSetupInfoState = { status: "ready", info: {
  suggestedSourceRoot: "src/agent-ui",
  modes: [
    { id: "assistant", title: "Assistant", description: "" },
    { id: "embedded", title: "Embedded", description: "" },
    { id: "platform", title: "Platform", description: "" },
  ],
} };

function draft(targetState: "missing" | "empty" | "occupied" = "missing"): CreatorSetupDraft {
  return { ...createEmptyCreatorSetupDraft(), mode: "assistant", sourceRoot: "src/agent-ui",
    validation: { status: targetState === "occupied" ? "invalid" : "valid", result: {
      valid: targetState !== "occupied",
      sourceRoot: { normalized: "src/agent-ui", parentExists: true, targetState },
      issues: targetState === "occupied" ? [{ code: "AGENT_UI_SOURCE_ROOT_NOT_EMPTY", message: "Occupied" }] : [],
    } } };
}

async function renderSetup(input: { draft?: CreatorSetupDraft; canInitialize?: boolean; debug?: boolean; infoState?: CreatorSetupInfoState } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const onModeChange = vi.fn();
  const props = { infoState: input.infoState ?? infoState, draft: input.draft ?? createEmptyCreatorSetupDraft(),
    canInitialize: input.canInitialize ?? false, debug: input.debug ?? false,
    onModeChange, onIntegrationChange: vi.fn(), onSourceRootChange: vi.fn(), onInitialize: vi.fn(), onRetryInfo: vi.fn() };
  await act(async () => root.render(<CreatorProjectSetup {...props} />));
  return { container, root, props, onModeChange };
}

function button(container: HTMLElement, text: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(text));
  if (match === undefined) throw new Error(`Missing button: ${text}`);
  return match;
}

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("CreatorProjectSetup", () => {
  it("shows all modes and suggested source root before selection", async () => {
    const { container, root, props } = await renderSetup({ draft: {
      ...createEmptyCreatorSetupDraft(), sourceRoot: "src/agent-ui",
    } });
    expect(button(container, "助手")).toBeTruthy();
    expect(button(container, "嵌入式")).toBeTruthy();
    expect(button(container, "工作台")).toBeTruthy();
    expect((container.querySelector("input") as HTMLInputElement).value).toBe("src/agent-ui");
    expect(button(container, "初始化 Agent UI").disabled).toBe(true);
    await act(async () => button(container, "助手").click());
    expect(props.onModeChange).toHaveBeenCalledWith("assistant");
    expect(button(container, "助手").getAttribute("aria-pressed")).toBe("false");
    await act(async () => root.render(<CreatorProjectSetup {...props} draft={{ ...props.draft, mode: "assistant" }} />));
    expect(button(container, "助手").getAttribute("aria-pressed")).toBe("true");
  });

  it("describes usable missing and empty roots and enables Initialize", async () => {
    const { container, root, props } = await renderSetup({ draft: draft(), canInitialize: true });
    expect(container.textContent).toContain("✓ 将创建新目录：src/agent-ui");
    expect(button(container, "初始化 Agent UI").disabled).toBe(false);
    await act(async () => root.render(<CreatorProjectSetup {...props} draft={draft("empty")} />));
    expect(container.textContent).toContain("✓ 将使用现有空目录：src/agent-ui");
  });

  it("shows an occupied-root message and hides its code outside debug mode", async () => {
    const { container, root, props } = await renderSetup({ draft: draft("occupied") });
    expect(container.textContent).toContain("这个目录已有文件");
    expect(container.textContent).not.toContain("AGENT_UI_SOURCE_ROOT_NOT_EMPTY");
    expect(button(container, "初始化 Agent UI").disabled).toBe(true);
    await act(async () => root.render(<CreatorProjectSetup {...props} debug />));
    expect(container.textContent).toContain("AGENT_UI_SOURCE_ROOT_NOT_EMPTY");
  });

  it("keeps package details in Setup", async () => {
    const { container } = await renderSetup({ draft: { ...draft(), error: {
      code: "AGENT_UI_PACKAGE_REQUIREMENTS_UNMET", message: "Package requirements are unmet.",
      details: [{ code: "PACKAGE_MISSING", message: "Missing @assistant-ui/react" }],
    } } });
    expect(container.textContent).toContain("缺少或不兼容的 Agent UI 依赖");
    expect(container.textContent).toContain("Missing @assistant-ui/react");
    expect(button(container, "助手").getAttribute("aria-pressed")).toBe("true");
    expect((container.querySelector("input") as HTMLInputElement).value).toBe("src/agent-ui");
  });

  it("disables editing during initialization", async () => {
    const { container } = await renderSetup({ draft: { ...draft(), initializing: true }, canInitialize: false });
    expect(button(container, "助手").disabled).toBe(true);
    expect((container.querySelector("input") as HTMLInputElement).disabled).toBe(true);
    expect(button(container, "正在初始化…").disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("正在创建 Agent UI 源码");
  });

  it("shows the exact manifest and only the additions before confirmation", async () => {
    const setupDraft = draft();
    if (setupDraft.validation.status !== "valid") throw new Error("Invalid fixture");
    setupDraft.validation.result = { ...setupDraft.validation.result, dependencyPlan: {
      id: "reviewed-plan", projectRoot: "C:\\Users\\用户\\My Project", manager: "pnpm", installRequired: true,
      packageJsonPath: "C:\\Users\\用户\\My Project\\package.json",
      devDependencies: {}, installCommand: "pnpm install",
      dependencies: { "lucide-react": "1.41.0" }, packages: [
        { name: "react", version: "18.3.1", required: [">=18 <20"], action: "reuse" },
        { name: "lucide-react", version: "1.41.0", required: ["1.41.0"], action: "install" },
      ],
    } };
    const { container, props } = await renderSetup({ draft: setupDraft, canInitialize: true });
    expect(container.querySelector(".creator-dependency-file-path")?.textContent).toBe("C:\\Users\\用户\\My Project\\package.json");
    expect(container.querySelector(".creator-dependency-plan")?.textContent).not.toContain("react 18.3.1");
    expect(container.querySelector(".creator-dependency-name")?.textContent).toBe("lucide-react");
    expect(container.querySelector(".creator-dependency-version")?.textContent).toBe("1.41.0");
    expect(container.textContent).toContain("添加后，请手动安装");
    expect(container.querySelector(".creator-dependency-manual code")?.textContent).toBe("pnpm install");
    expect(container.textContent).not.toContain("参阅");
    expect(props.onInitialize).not.toHaveBeenCalled();
    await act(async () => button(container, "确认添加依赖").click());
    expect(props.onInitialize).toHaveBeenCalledTimes(1);
  });

  it("keeps initialization available when dependency installation is pending", async () => {
    const setupDraft = draft();
    if (setupDraft.validation.status !== "valid") throw new Error("Invalid fixture");
    setupDraft.validation.result = { ...setupDraft.validation.result, dependencyPlan: {
      id: "prepared", projectRoot: "C:\\用户\\My Project", manager: "pnpm", installRequired: true,
      packageJsonPath: "C:\\用户\\My Project\\package.json",
      dependencies: {}, devDependencies: {}, installCommand: "pnpm install",
      packages: [{ name: "lucide-react", version: "1.41.0", required: ["1.41.0"], action: "install" }],
    } };
    const { container } = await renderSetup({ draft: setupDraft, canInitialize: true });
    expect(container.textContent).toContain("pnpm install");
    expect(container.textContent).toContain("依赖声明已添加");
    expect(container.querySelector(".creator-dependency-manual code")?.textContent).toBe("pnpm install");
    expect(container.querySelector(".creator-project-setup-fields")?.hasAttribute("hidden")).toBe(false);
    expect(container.textContent).toContain("不作为初始化门槛");
    expect(button(container, "初始化 Agent UI").disabled).toBe(false);
    expect(container.textContent).not.toContain("确认添加依赖");
  });
});

it.each([
  "/Users/example/very-long-project-name/package.json",
  "C:\\Users\\用户\\My Project\\package.json",
  "\\\\server\\share\\My Project\\package.json",
])("renders the server-resolved package.json path verbatim: %s", async packageJsonPath => {
  const setupDraft = draft();
  if (setupDraft.validation.status !== "valid") throw new Error("Invalid fixture");
  setupDraft.validation.result = { ...setupDraft.validation.result, dependencyPlan: {
    id: "exact-file", projectRoot: "unused", packageJsonPath, manager: "pnpm", installRequired: true,
    dependencies: { "@za38.03/agent-ui-runtime": "0.0.1" }, devDependencies: { tailwindcss: "4.3.3" },
    installCommand: "pnpm install", packages: [],
  } };
  const { container } = await renderSetup({ draft: setupDraft, canInitialize: true });
  expect(container.querySelector(".creator-dependency-file-path")?.textContent).toBe(packageJsonPath);
  expect([...container.querySelectorAll(".creator-dependency-group h4")].map(node => node.textContent)).toEqual(["运行依赖", "开发依赖"]);
  expect(container.querySelectorAll(".creator-dependency-name")).toHaveLength(2);
});

it.each([
  path.posix.resolve("/Users/example/My Project", "src/agent-ui"),
  path.win32.resolve("C:\\Users\\example\\我的项目", "src/agent-ui"),
  path.win32.resolve("\\\\server\\share\\My Project", "src/agent-ui"),
])("shows the server-resolved absolute target unchanged: %s", async (absolutePath) => {
  const setupDraft = draft();
  if (setupDraft.validation.status !== "valid") throw new Error("Invalid fixture");
  setupDraft.validation.result = { ...setupDraft.validation.result,
    sourceRoot: { ...setupDraft.validation.result.sourceRoot, absolutePath } };
  const { container } = await renderSetup({ draft: setupDraft, canInitialize: true });
  expect(container.querySelector(".creator-setup-target-path")?.textContent).toBe(absolutePath);
});

it("shows Vue version advisories without disabling initialization", async () => {
  const setupDraft = draft();
  if (setupDraft.validation.status !== "valid") throw new Error("Invalid fixture");
  setupDraft.sourceRoot = "agent-ui";
  setupDraft.validation.result = { ...setupDraft.validation.result,
    sourceRoot: { normalized: "agent-ui", parentExists: true, targetState: "missing" },
    compatibilityPlan: { id: "vue-advisory", producerRoot: "agent-ui", manager: "pnpm",
      dependencies: { react: "20.0.0", "react-dom": "21.0.0" }, devDependencies: { tailwindcss: "99.0.0" },
      advisories: [{ name: "react", version: "20.0.0", required: ">=18 <20" }],
    },
  };
  const usable = canInitializeCreatorProject({ workspaceStatus: "uninitialized", draft: setupDraft, workspaceBusy: false, setupNeedsRefresh: false });
  expect(usable).toBe(true);
  const { container, props } = await renderSetup({ draft: setupDraft, canInitialize: usable,
    infoState: { status: "ready", info: { ...infoState.info!, hostFramework: "vue" } },
  });
  expect(container.textContent).toContain("react：当前声明或版本 20.0.0，参考要求 >=18 <20");
  expect(container.textContent).toContain("此提示不影响继续初始化");
  const action = container.querySelector<HTMLButtonElement>(".creator-project-setup-actions button");
  expect(action?.disabled).toBe(false);
  await act(async () => action?.click());
  expect(props.onInitialize).toHaveBeenCalledOnce();
});
