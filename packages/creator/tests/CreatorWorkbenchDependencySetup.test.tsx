// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../src/ui/workspaceClient.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/ui/workspaceClient.js")>(),
  getWorkspaceState: vi.fn(), getWorkspaceSetup: vi.fn(),
  validateWorkspaceSetup: vi.fn(), initializeWorkspaceProjectRequest: vi.fn(),
}));
vi.mock("../src/ui/CreatorPluginUpdates.js", () => ({ CreatorPluginUpdates: () => null }));
vi.mock("../src/ui/MockServicePanel.js", () => ({ MockServicePanel: () => null }));

import { CreatorWorkbench } from "../src/ui/CreatorWorkbench.js";
import { getWorkspaceState, getWorkspaceSetup, validateWorkspaceSetup, initializeWorkspaceProjectRequest } from "../src/ui/workspaceClient.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined; document.body.replaceChildren();
  localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function button(container: HTMLElement, text: string) {
  const result = [...container.querySelectorAll("button")].find(node => node.textContent?.includes(text));
  if (!result) throw new Error(`Missing button ${text}`);
  return result;
}

it("allows initialization after dependency declarations without waiting for installation", async () => {
  localStorage.clear(); sessionStorage.clear(); HTMLElement.prototype.scrollTo = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ commands: [] })));
  const state = { status: "uninitialized" as const, workspace: { id: "setup-project", name: "Project", displayPath: "/work/My Project" } };
  vi.mocked(getWorkspaceState).mockResolvedValue(state);
  vi.mocked(getWorkspaceSetup).mockResolvedValue({ suggestedSourceRoot: "src/agent-ui", modes: [{ id: "platform", title: "Platform", description: "" }] });
  let prepared = false;
  vi.mocked(validateWorkspaceSetup).mockImplementation(async () => ({
    valid: true, issues: [], sourceRoot: { normalized: "src/agent-ui", parentExists: true, targetState: "missing" },
    dependencyPlan: { id: prepared ? "prepared" : "new", projectRoot: "/work/My Project", packageJsonPath: "/work/My Project/package.json", manager: "pnpm", installCommand: "pnpm install", installRequired: true,
      dependencies: prepared ? {} : { "lucide-react": "1.41.0" }, devDependencies: {},
      packages: [{ name: "lucide-react", version: "1.41.0", required: ["1.41.0"], action: "install" }],
    },
  }));
  vi.mocked(initializeWorkspaceProjectRequest).mockImplementation(async () => { prepared = true; return state; });
  const container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<CreatorWorkbench>Preview</CreatorWorkbench>); });
  await act(async () => button(container, "工作台").click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  const content = container.querySelector(".creator-project-setup-content") as HTMLElement;
  content.scrollTop = 500;
  await act(async () => button(container, "确认添加依赖").click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(initializeWorkspaceProjectRequest).toHaveBeenCalledTimes(1);
  expect(container.querySelector(".creator-dependency-manual code")?.textContent).toBe("pnpm install");
  expect(container.textContent).toContain("不作为初始化门槛");
  expect(container.textContent).not.toContain("Creator 服务暂不可用");
  expect(container.querySelector(".creator-project-setup-fields")?.hasAttribute("hidden")).toBe(false);
  await act(async () => button(container, "初始化 Agent UI").click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(initializeWorkspaceProjectRequest).toHaveBeenCalledTimes(2);
});

it("waits for a choice and discards the previous directory and plan when switching integration", async () => {
  vi.clearAllMocks();
  HTMLElement.prototype.scrollTo = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ commands: [] })));
  const state = { status: "uninitialized" as const, workspace: { id: "unknown", name: "Project", displayPath: "/work/unknown" } };
  vi.mocked(getWorkspaceState).mockResolvedValue(state);
  vi.mocked(getWorkspaceSetup).mockResolvedValue({
    requiresIntegrationChoice: true, suggestedSourceRoot: "src/agent-ui", modes: [{ id: "platform", title: "Platform", description: "" }],
  });
  vi.mocked(validateWorkspaceSetup).mockImplementation(async ({ sourceRoot, integration }) => ({
    valid: true, issues: [], sourceRoot: { normalized: sourceRoot, parentExists: true, targetState: "empty" },
    ...(integration === "bridge" ? { compatibilityPlan: {
      id: "bridge-plan", manager: "npm" as const, producerRoot: sourceRoot, dependencies: {}, devDependencies: {},
    } } : {}),
  }));
  vi.mocked(initializeWorkspaceProjectRequest).mockResolvedValue(state);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<CreatorWorkbench>Preview</CreatorWorkbench>); });
  const field = () => container.querySelector<HTMLInputElement>("#creator-setup-source-root");
  const choose = async (value: string) => act(async () => container.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click());
  const waitValidation = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(container.textContent).toContain("选择接入方式");
  expect(container.querySelector("input:checked")).toBeNull();
  expect(field()).toBeNull();
  expect(validateWorkspaceSetup).not.toHaveBeenCalled();
  await choose("react");
  expect(field()?.value).toBe("src/agent-ui");
  await act(async () => button(container, "工作台").click());
  await waitValidation();
  expect(vi.mocked(validateWorkspaceSetup).mock.lastCall?.[0].integration).toBe("react");
  await choose("bridge");
  expect(field()?.value).toBe("agent-ui");
  expect(button(container, "创建工程并安装依赖").disabled).toBe(true);
  await waitValidation();
  expect(vi.mocked(validateWorkspaceSetup).mock.lastCall?.[0].integration).toBe("bridge");
  await act(async () => button(container, "创建工程并安装依赖").click());
  expect(vi.mocked(initializeWorkspaceProjectRequest).mock.lastCall?.[0]).toMatchObject({
    integration: "bridge", sourceRoot: "agent-ui", planId: "bridge-plan", workspaceId: "unknown",
  });
});
