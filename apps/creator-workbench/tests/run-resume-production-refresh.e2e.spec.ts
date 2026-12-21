import { historyListResponse, historyDetailResponse } from "./support/history-backend.js";
import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { build, preview as serveProduction } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { createConnectionHostFixture } from "./support/agent-connection-host.js";

test("production build of the generated stream replays only the running turn after a URL refresh without sending again", async ({ page }) => {
  const fixture = await createConnectionHostFixture({ prepareHost: async root => {
    await writeFile(path.join(root, "index.html"), '<div id="root"></div><script type="module" src="/src/main.tsx"></script>');
    await writeFile(path.join(root, "src/main.tsx"), `
      import { createRoot } from "react-dom/client";
      import { Agent } from "./agent-ui";
      import { createConversationDataSource } from "./agent-ui/services/conversations";
      import "./host.css";
      const source = createConversationDataSource({ endpoint: "/history" });
      createRoot(document.getElementById("root")!).render(
        <Agent syncThreadToUrl conversationDataSource={source} endpoint="/agent" />
      );`);
  } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const sends: Array<{ threadId: string; runId: string }> = [];
  const joins: unknown[] = [];
  let production: Awaited<ReturnType<typeof serveProduction>> | undefined;
  try {
    await build({ configFile: false, root: fixture.hostRoot, plugins: [react(), tailwind()], resolve: { dedupe: ["react", "react-dom"] }, logLevel: "error" });
    production = await serveProduction({ configFile: false, root: fixture.hostRoot, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
    const productionUrl = production.resolvedUrls?.local[0];
    if (!productionUrl) throw new Error("Production preview unavailable");
    fixture.enableCors();
    await page.route(`${productionUrl}agent`, async route => {
      const input = JSON.parse(route.request().postData() ?? "{}") as { threadId: string; runId: string };
      sends.push({ threadId: input.threadId, runId: input.runId });
      await route.continue({ url: fixture.agentEndpoint });
    });
    await page.route(`${productionUrl}history/**`, async route => {
      const pathName = new URL(route.request().url()).pathname;
      const run = sends[0];
      if (pathName === "/history/conversations") {
        return route.fulfill({ json: historyListResponse(run ? [{ id: run.threadId, title: "Report" }] : []) });
      }
      if (!run) return route.fulfill({ status: 404 });
      if (pathName === "/history/stream") {
        joins.push(JSON.parse(route.request().postData() ?? "{}") as unknown);
        const events = [
          { type: "RUN_STARTED", ...run },
          { type: "TEXT_MESSAGE_START", messageId: "reply", role: "assistant" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "reply", delta: "wire:first" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "reply", delta: " joined" },
          { type: "TEXT_MESSAGE_END", messageId: "reply" },
          { type: "RUN_FINISHED", ...run },
        ];
        return route.fulfill({ contentType: "text/event-stream", body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") });
      }
      const detail = historyDetailResponse({ id: run.threadId, title: "Report", history: {
        messages: [{ id: "question", type: "human", content: "Generate report" }],
      } });
      return route.fulfill({ json: { ...detail, body: { ...detail.body, status: "running" } } });
    });
    await page.goto(productionUrl);
    await page.locator(".aui-composer-root").getByRole("textbox").fill("Generate report");
    await page.locator(".aui-composer-send").click();
    await expect(page.locator(".aui-thread-root")).toContainText("wire:first");
    expect(new URL(page.url()).searchParams.get("threadId")).toBe(sends[0]?.threadId);
    await page.reload();
    await expect(page.locator(".aui-thread-root")).toContainText("wire:first joined", { timeout: 15_000 });
    await expect(page.locator('[data-role="user"]')).toHaveCount(1);
    expect((await page.locator(".aui-thread-root").innerText()).split("wire:first")).toHaveLength(2);
    expect(sends).toHaveLength(1);
    expect(joins).toEqual([{ threadId: sends[0]?.threadId }]);
    expect(errors).toEqual([]);
  } finally {
    await new Promise<void>(resolve => production ? production.httpServer.close(() => resolve()) : resolve());
    await fixture.close();
  }
});
