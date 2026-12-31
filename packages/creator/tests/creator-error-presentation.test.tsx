// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/ui/workspaceClient.js", async importOriginal => ({
  ...await importOriginal<typeof import("../src/ui/workspaceClient.js")>(),
  getWorkspaceState: vi.fn(async () => ({
    status: "ready",
    workspace: { id: "workspace-1", name: "Project", displayPath: "/project" },
    project: { mode: "platform", sourceRoot: "agent-ui" },
    runtime: { status: "ready" },
  })),
}));
vi.mock("../src/ui/CreatorPluginUpdates.js", () => ({ CreatorPluginUpdates: () => null }));
vi.mock("../src/ui/MockServicePanel.js", () => ({ MockServicePanel: () => null }));

import { CreatorWorkbench } from "../src/ui/CreatorWorkbench.js";
import { creatorRuntimeErrorMessage, extractCreatorErrorCode } from "../src/ui/creatorRuntimeError.js";
import { resolveCreatorLocaleMessages } from "../src/ui/i18n/locale.js";
import { formatCreatorErrorPresentation, resolveDisplayedCreatorError } from "../src/ui/run-outcome.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

function sseStream(events: Record<string, unknown>[]): Response {
  return new Response(
    events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

async function mountWorkbench(locale: "zh-CN" | "en-US" = "zh-CN"): Promise<{ root: Root; container: HTMLDivElement }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <CreatorWorkbench locale={locale} previewWorkspaceId="workspace-1">
        Preview
      </CreatorWorkbench>,
    );
  });
  return { root, container };
}

async function submitPrompt(container: HTMLDivElement, text: string): Promise<void> {
  const input = container.querySelector("#creator-request") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    (container.querySelector(".creator-panel-composer") as HTMLFormElement)
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  sessionStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount());
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Creator error copy and structured formatting", () => {
  it("maps provider, transcript, and ACP error codes in both zh-CN and en-US", () => {
    const zh = resolveCreatorLocaleMessages("zh-CN");
    const en = resolveCreatorLocaleMessages("en-US");

    expect(creatorRuntimeErrorMessage("PROVIDER_HTTP_485", "PROVIDER_HTTP_485", zh)).toContain("HTTP 485");
    expect(creatorRuntimeErrorMessage("PROVIDER_HTTP_485", "PROVIDER_HTTP_485", en)).toContain("HTTP 485");
    expect(creatorRuntimeErrorMessage("PROVIDER_RATE_LIMITED", "PROVIDER_RATE_LIMITED", zh)).toContain("429");
    expect(creatorRuntimeErrorMessage("PROVIDER_RATE_LIMITED", "PROVIDER_RATE_LIMITED", en)).toContain("429");
    expect(creatorRuntimeErrorMessage("TRANSCRIPT_RECORD_CONFLICT", "TRANSCRIPT_RECORD_CONFLICT", zh)).toContain("清空会话");
    expect(creatorRuntimeErrorMessage("CREATOR_ACP_AGENT_NOT_FOUND", "missing", en)).toContain("Harness ACP");
    expect(creatorRuntimeErrorMessage("CONFIGURATION_ERROR", "bad config", zh)).toContain(".env.local");
  });

  it("unwraps specific error codes buried behind generic wrapper codes", () => {
    expect(extractCreatorErrorCode("CREATOR_RUN_FAILED", "PROVIDER_HTTP_485")).toBe("PROVIDER_HTTP_485");
    const zh = resolveCreatorLocaleMessages("zh-CN");
    const presented = formatCreatorErrorPresentation({
      code: "CREATOR_RUN_FAILED",
      message: "PROVIDER_RATE_LIMITED",
      metadata: {
        creatorRunOutcome: {
          status: "failed",
          changeStatus: "none",
          changedPaths: [],
          toolErrors: [],
        },
      },
      messages: zh,
    });
    expect(presented.code).toBe("PROVIDER_RATE_LIMITED");
    expect(presented.headline).toContain("HTTP 429");
    expect(presented.details.some(line => line.includes("没有修改项目文件"))).toBe(true);
    expect(presented.details.some(line => line.includes("未自动重试"))).toBe(true);
  });

  it("upgrades legacy sessionStorage string-only errors into structured display", () => {
    const zh = resolveCreatorLocaleMessages("zh-CN");
    const resolved = resolveDisplayedCreatorError(
      {
        content: [
          "本次任务未完成。",
          "本轮没有修改项目文件，页面保持原样。",
          "TRANSCRIPT_RECORD_CONFLICT",
          "当前请求尚未完成，可根据以上原因继续定位；未自动重试。",
        ].join("\n"),
      },
      zh,
    );
    expect(resolved.code).toBe("TRANSCRIPT_RECORD_CONFLICT");
    expect(resolved.headline).toContain("清空会话");
    expect(resolved.details).toContain("本轮没有修改项目文件，页面保持原样。");
  });
});

describe("CreatorWorkbench prominent error UI", () => {
  it("renders a prominent alert card and dismissible composer error banner on RUN_ERROR", async () => {
    let runCount = 0;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { threadId: string; runId: string };
      runCount += 1;
      if (runCount === 1) {
        return sseStream([
          { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
          {
            type: "RUN_ERROR",
            code: "PROVIDER_HTTP_485",
            message: "PROVIDER_HTTP_485",
            metadata: {
              creatorRunOutcome: {
                status: "failed",
                code: "PROVIDER_HTTP_485",
                changeStatus: "none",
                changedPaths: [],
                toolErrors: [],
              },
            },
          },
        ]);
      }
      return sseStream([
        { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
        { type: "TEXT_MESSAGE_START", messageId: "ok-1", role: "assistant" },
        { type: "TEXT_MESSAGE_CONTENT", messageId: "ok-1", delta: "已恢复正常。" },
        { type: "TEXT_MESSAGE_END", messageId: "ok-1" },
        { type: "RUN_FINISHED", threadId: body.threadId, runId: body.runId, result: { completion: "success" } },
      ]);
    }));

    const { container } = await mountWorkbench("zh-CN");
    await submitPrompt(container, "帮我调整布局");

    const errorCard = container.querySelector('.creator-panel-message--error[role="alert"]');
    expect(errorCard).not.toBeNull();
    expect(errorCard?.querySelector(".creator-error-code-badge")?.textContent).toBe("PROVIDER_HTTP_485");
    expect(errorCard?.querySelector(".creator-error-headline")?.textContent).toContain("HTTP 485");
    expect(errorCard?.querySelector(".creator-error-details")?.textContent).toContain("没有修改项目文件");

    const banner = container.querySelector('.creator-composer-error-banner[role="alert"]');
    expect(banner).not.toBeNull();
    expect(banner?.querySelector(".creator-composer-error-code")?.textContent).toBe("PROVIDER_HTTP_485");
    expect(banner?.querySelector(".creator-composer-error-text")?.textContent).toContain("HTTP 485");

    const dismissButton = banner?.querySelector('button[aria-label="关闭错误提示"]') as HTMLButtonElement | null;
    expect(dismissButton).not.toBeNull();
    await act(async () => { dismissButton?.click(); });
    expect(container.querySelector(".creator-composer-error-banner")).toBeNull();
    expect(container.querySelector(".creator-panel-message--error")).not.toBeNull();

    await submitPrompt(container, "再试一次");
    expect(container.textContent).toContain("已恢复正常。");
    expect(container.querySelector(".creator-composer-error-banner")).toBeNull();
  });

  it("displays localized en-US rate limit alerts and restores legacy stored errors cleanly", async () => {
    sessionStorage.setItem("agent-ui-creator-conversation:workspace-1", JSON.stringify({
      threadId: "thread-legacy",
      items: [
        {
          kind: "message",
          id: "legacy-err",
          role: "error",
          content: "本次任务未完成。\nTRANSCRIPT_RECORD_CONFLICT",
        },
      ],
      agentMessages: [],
    }));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { threadId: string; runId: string };
      return sseStream([
        { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
        {
          type: "RUN_ERROR",
          code: "PROVIDER_RATE_LIMITED",
          message: "PROVIDER_RATE_LIMITED",
          metadata: {
            creatorRunOutcome: {
              status: "failed",
              changeStatus: "none",
              changedPaths: [],
              toolErrors: [],
            },
          },
        },
      ]);
    }));

    const { container } = await mountWorkbench("en-US");
    const legacyCard = container.querySelector(".creator-panel-message--error");
    expect(legacyCard?.querySelector(".creator-error-code-badge")?.textContent).toBe("TRANSCRIPT_RECORD_CONFLICT");
    expect(legacyCard?.querySelector(".creator-error-headline")?.textContent).toContain("Clear the conversation");

    await submitPrompt(container, "Update button style");
    const cards = container.querySelectorAll(".creator-panel-message--error");
    expect(cards).toHaveLength(2);
    expect(cards[1]?.querySelector(".creator-error-code-badge")?.textContent).toBe("PROVIDER_RATE_LIMITED");
    expect(cards[1]?.querySelector(".creator-error-headline")?.textContent).toContain("HTTP 429");
    expect(container.querySelector(".creator-composer-error-banner")?.textContent).toContain("PROVIDER_RATE_LIMITED");
  });

  it("keeps blocked business outcomes in the transcript without showing the runtime error banner", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { threadId: string; runId: string };
      return sseStream([
        { type: "RUN_STARTED", threadId: body.threadId, runId: body.runId },
        { type: "TEXT_MESSAGE_START", messageId: "blocked-1", role: "assistant" },
        { type: "TEXT_MESSAGE_CONTENT", messageId: "blocked-1", delta: "当前请求仍有未完成的交付项，尚不能确认完成。" },
        { type: "TEXT_MESSAGE_END", messageId: "blocked-1" },
        {
          type: "RUN_FINISHED",
          threadId: body.threadId,
          runId: body.runId,
          result: {
            completion: "blocked",
            creatorRunOutcome: {
              status: "failed",
              changeStatus: "none",
              changedPaths: [],
              toolErrors: [{ toolName: "connect_yst_login", reason: "YST_CUSTOM_HOST_REVIEW_REQUIRED" }],
            },
          },
        },
      ]);
    }));

    const { container } = await mountWorkbench("zh-CN");
    await submitPrompt(container, "帮我接入一事通登录");

    expect(container.textContent).toContain("本次任务未完成");
    expect(container.textContent).toContain("YST_CUSTOM_HOST_REVIEW_REQUIRED");
    expect(container.querySelector(".creator-composer-error-banner")).toBeNull();
  });
});
