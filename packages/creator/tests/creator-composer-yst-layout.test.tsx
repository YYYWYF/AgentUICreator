// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockProjectMode: "platform" | "assistant" = "platform";

vi.mock("../src/ui/workspaceClient.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/ui/workspaceClient.js")>(),
  getWorkspaceState: vi.fn(async () => ({
    status: "ready",
    workspace: { id: "workspace-1", name: "Project", displayPath: "/project" },
    project: { mode: mockProjectMode, sourceRoot: "agent-ui" },
    runtime: { status: "ready" },
  })),
}));
vi.mock("../src/ui/CreatorPluginUpdates.js", () => ({ CreatorPluginUpdates: () => null }));
vi.mock("../src/ui/MockServicePanel.js", () => ({ MockServicePanel: () => null }));

import { CreatorWorkbench } from "../src/ui/CreatorWorkbench.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

async function mountWorkbench(): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <CreatorWorkbench locale="zh-CN" previewWorkspaceId="workspace-1">
        Preview
      </CreatorWorkbench>,
    );
  });
  return container;
}

async function typePrompt(container: HTMLDivElement, text: string): Promise<void> {
  const input = container.querySelector("#creator-request") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  mockProjectMode = "platform";
  sessionStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount());
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("Creator composer YST notice and action row styling", () => {
  it("applies styled notice box and wide-action class when YST login is mentioned in platform mode", async () => {
    const container = await mountWorkbench();
    expect(container.querySelector(".creator-composer-notice")).toBeNull();
    expect(container.querySelector(".creator-composer-actions-wide")).toBeNull();

    await typePrompt(
      container,
      "帮我给当前独立应用接入官方一事通登录插件，保留现有聊天和历史会话功能",
    );

    const notice = container.querySelector<HTMLElement>(".creator-composer-notice");
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.textContent).toContain("本次使用 Creator 工具");
    expect(notice?.classList.contains("creator-composer-notice-warning")).toBe(false);
    expect(container.querySelector(".creator-composer-actions.creator-composer-actions-wide")).not.toBeNull();
    expect(container.querySelector('button[type="submit"]')?.textContent).toContain("用 Creator 工具发送");
  });

  it("applies warning notice styling and keeps regular action row for non-platform projects", async () => {
    mockProjectMode = "assistant";
    const container = await mountWorkbench();

    await typePrompt(container, "接入一事通登录");

    const notice = container.querySelector<HTMLElement>(".creator-composer-notice.creator-composer-notice-warning");
    expect(notice).not.toBeNull();
    expect(notice?.getAttribute("role")).toBe("status");
    expect(container.querySelector(".creator-composer-actions-wide")).toBeNull();
  });
});
