import { test, expect } from "@playwright/test";
import { cp, mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, normalizePath, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createMockAgentVitePlugin, createMockConversationApiVitePlugin } from "@za38.03/agent-ui-creator/mock-agent";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
const modes = ["platform", "assistant", "embedded"] as const;
const hosts = { platform: "creator-host-sandbox", assistant: "creator-assistant-host", embedded: "creator-embedded-host" };
let server: ViteDevServer;
let fixture: string;
let origin: string;

test.beforeAll(async ({ browser }) => {
  console.log(`Browser CSS verification: Chromium ${browser.version()}`);
  if (process.env.AGENT_UI_BROWSER_MAJOR) {
    expect(browser.version().split(".")[0]).toBe(process.env.AGENT_UI_BROWSER_MAJOR);
  }
  fixture = await mkdtemp(path.resolve(".browser-css-e2e-"));
  await cp(path.join(workspace, "packages/creator/dist/browser"), path.join(fixture, "public"), { recursive: true });
  await writeFile(path.join(fixture, "dock-host.html"), '<meta charset="utf-8"><script src="/dock-client.js"></script>');
  for (const mode of modes) {
    const source = `/@fs/${normalizePath(path.join(workspace, "examples", hosts[mode], "src/agent-ui/index.ts"))}`;
    const history = `/@fs/${normalizePath(path.join(workspace, "examples", hosts[mode], "src/agent-ui/services/conversations.ts"))}`;
    await writeFile(path.join(fixture, `${mode}.html`), `<div id="root"></div><script type="module" src="/${mode}.tsx"></script>`);
    await writeFile(path.join(fixture, `${mode}.tsx`), `
      import { createRoot } from "react-dom/client";
      import { Agent } from ${JSON.stringify(source)};
      import { createConversationDataSource } from ${JSON.stringify(history)};
      import "./fixture.css";
      const requested = new URLSearchParams(location.search).get("theme");
      const theme = requested === "light" || requested === "dark" ? requested : "violet";
      const conversationDataSource = createConversationDataSource({ endpoint: "/__agent-ui/mock-data" });
      createRoot(document.getElementById("root")!).render(<Agent endpoint="/agent" locale="zh-CN" theme={theme} conversationDataSource={conversationDataSource} />);
    `);
  }
  await writeFile(path.join(fixture, "web-component.html"), `<style>agent-ui{display:block;width:680px;height:900px}</style><script type="module" src="/@fs/${normalizePath(path.join(workspace, "examples/web-component-vue3/public/agent-ui.js"))}"></script><agent-ui endpoint="/agent" locale="zh-CN" theme="violet"></agent-ui>`);
  await writeFile(path.join(fixture, "generative-ui.html"), '<div id="root"></div><script type="module" src="/generative-ui.tsx"></script>');
  const plugins = `/@fs/${normalizePath(path.join(workspace, "packages/plugins/dist"))}`;
  await writeFile(path.join(fixture, "generative-ui.tsx"), `
    import { createRoot } from "react-dom/client";
    import { AgentUIRoot, AgentUILocaleProvider } from "${plugins}/index.js";
    import "${plugins}/styles-base.css";
    import "${plugins}/generative-ui.css";
    createRoot(document.getElementById("root")!).render(<AgentUILocaleProvider locale="zh-CN"><AgentUIRoot theme="violet"><div className="agent-ui-conversation">
      <p data-aui="caption">caption</p><div data-aui="alert" data-aui-tone="danger">error</div>
      <div data-aui="card" data-aui-surface="default">card</div>
    </div></AgentUIRoot></AgentUILocaleProvider>);
  `);
  const creatorComponents = `/@fs/${normalizePath(path.join(workspace, "packages/creator/src/ui/components"))}`;
  await writeFile(path.join(fixture, "creator.html"), '<div id="root"></div><script type="module" src="/creator.tsx"></script>');
  await writeFile(path.join(fixture, "creator.tsx"), `
    import { createRoot } from "react-dom/client";
    import { Textarea } from "${creatorComponents}/textarea.tsx";
    import { Button } from "${creatorComponents}/button.tsx";
    import "${creatorComponents}/creator-ui.css";
    createRoot(document.getElementById("root")!).render(<div className="creator-ui-scope" style={{width:400,padding:24}}>
      <Textarea aria-label="default rows" defaultValue={"line 1\\nline 2\\nline 3"} />
      <Textarea aria-label="explicit rows" rows={2} />
      <Button>submit</Button>
    </div>);
  `);
  await writeFile(path.join(fixture, "fixture.css"), "html,body,#root { margin:0; height:900px; width:1100px; } body { background:#f8fafc; }");
  server = await createServer({
    configFile: false,
    root: fixture,
    cacheDir: path.join(fixture, ".vite"),
    plugins: [react(), tailwindcss(), createMockAgentVitePlugin({ endpoint: "/agent", defaultScenarioId: "reasoning-tool-success" }), createMockConversationApiVitePlugin({ endpoint: "/__agent-ui/mock-data" })],
    server: { host: "127.0.0.1", port: 0, hmr: false, fs: { allow: [workspace] } },
  });
  await server.listen();
  origin = server.resolvedUrls!.local[0]!;
});

test.afterAll(async () => {
  await server?.close();
  if (fixture) await rm(fixture, { recursive: true, force: true });
});

for (const mode of modes) for (const theme of ["light", "dark", "violet"] as const) {
  test(`${mode} ${theme}: readable themes, usable composer and aligned header`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}${mode}.html?theme=${theme}`);
    if (mode === "assistant") {
      await page.locator(".agent-ui-assistant-trigger").click();
    }
    const welcome = page.getByRole("heading", { name: "您好，有什么可以帮您？", exact: true });
    await expect(welcome).toBeVisible();
    const root = page.locator(".agent-ui-root");
    await expect(root).toHaveAttribute("data-theme", theme);
    const colors = await root.evaluate(element => {
      const s = getComputedStyle(element);
      return { background: s.getPropertyValue("--background").trim(), foreground: s.color, selected: s.getPropertyValue("--agent-brand-selected").trim() };
    });
    expect(colors.background).not.toMatch(/oklch|oklab/u);
    expect(colors.foreground).toMatch(/^rgb/u);
    if (!await page.evaluate(() => CSS.supports("color", "color-mix(in srgb, black, white)"))) {
      expect(colors.selected).not.toContain("color-mix(");
    }
    await expect(page.locator(".aui-thread-root").first()).toHaveCSS("display", "flex");
    if (mode === "platform") {
      const offset = await page.locator('[data-slot="aui_thread-list-search-icon"]').evaluate(icon => {
        const a = icon.getBoundingClientRect();
        const b = icon.parentElement!.querySelector("input")!.getBoundingClientRect();
        return Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
      });
      expect(offset).toBeLessThan(1);
    }
    if (mode !== "platform") {
      const decoration = await welcome.evaluate(heading => {
        const root = heading.parentElement!;
        const star = getComputedStyle(root, "::after");
        return { display: star.display, mask: star.getPropertyValue("-webkit-mask-image"), color: star.backgroundColor };
      });
      expect(decoration.display).not.toBe("none");
      expect(decoration.mask).toContain("data:image/svg+xml");
      expect(decoration.color).not.toBe("rgba(0, 0, 0, 0)");
      const centers = await page.getByRole("button", { name: "新建会话", exact: true }).evaluate(button => {
        const history = document.querySelector(".conversation-thread-list-popover-trigger")!;
        const a = button.getBoundingClientRect(), b = history.getBoundingClientRect();
        return Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
      });
      expect(centers).toBeLessThan(1);
      await page.getByRole("button", { name: "历史会话", exact: true }).click();
      const history = page.getByRole("dialog", { name: "历史会话", exact: true });
      await expect(history).toBeVisible();
      await history.click({ trial: true });
      await page.keyboard.press("Escape");
    }
    const input = page.getByRole("textbox", { name: "消息输入框", exact: true });
    await input.fill("Chrome 94\n输入框验证\n第三行");
    await expect(input).toHaveValue("Chrome 94\n输入框验证\n第三行");
    const size = await input.boundingBox();
    expect(size?.height).toBeGreaterThan(40);
    await page.screenshot({ path: info.outputPath(`${mode}-${theme}.png`) });
    if (theme === "violet") {
      await page.getByRole("button", { name: "发送消息", exact: true }).click();
      await expect(page.locator(".aui-md").last()).toContainText("生命周期投影相关实现。");
    }
    expect(errors).toEqual([]);
  });
}

test("standalone Web Component preserves its themed Shadow DOM on the minimum browser", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${origin}web-component.html`);
  await expect(page.getByRole("heading", { name: "您好，有什么可以帮您？", exact: true })).toBeVisible();
  const input = page.getByRole("textbox", { name: "消息输入框", exact: true });
  await input.fill("Shadow DOM Chrome 94");
  await expect(input).toHaveValue("Shadow DOM Chrome 94");
  const star = await page.getByRole("heading", { name: "您好，有什么可以帮您？", exact: true }).evaluate(heading => getComputedStyle(heading.parentElement!, "::after").getPropertyValue("-webkit-mask-image"));
  expect(star).toContain("data:image/svg+xml");
  await page.screenshot({ path: info.outputPath("web-component.png") });
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".aui-md").last()).toContainText("生命周期投影相关实现。");
  expect(errors).toEqual([]);
});

test("embedded narrow container keeps the welcome icon and header controls aligned", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${origin}embedded.html?theme=violet`);
  await page.addStyleTag({ content: "html,body,#root { width:100%; height:100vh; }" });
  await expect(page.getByRole("heading", { name: "您好，有什么可以帮您？", exact: true })).toBeVisible();
  const controls = await page.getByRole("button", { name: "新建会话", exact: true }).evaluate(button => {
    const history = document.querySelector(".conversation-thread-list-popover-trigger")!;
    const a = button.getBoundingClientRect(), b = history.getBoundingClientRect();
    return { offset: Math.abs(a.y + a.height / 2 - b.y - b.height / 2), right: b.right, width: document.documentElement.clientWidth };
  });
  expect(controls.offset).toBeLessThan(1);
  expect(controls.right).toBeLessThanOrEqual(controls.width);
  await page.screenshot({ path: info.outputPath("embedded-narrow.png") });
});

test("Generative UI retains muted text, error surfaces and card borders", async ({ page }) => {
  await page.goto(`${origin}generative-ui.html`);
  const caption = page.locator('[data-aui="caption"]');
  await expect(caption).toBeVisible();
  const colors = await page.locator(".agent-ui-conversation").evaluate(element => {
    const caption = getComputedStyle(element.querySelector('[data-aui="caption"]')!);
    const error = getComputedStyle(element.querySelector('[data-aui="alert"]')!);
    const card = getComputedStyle(element.querySelector('[data-aui="card"]')!);
    return { caption: caption.color, background: error.backgroundColor, border: card.borderTopWidth };
  });
  expect(await page.evaluate(value => CSS.supports("color", value), colors.caption)).toBe(true);
  if (!await page.evaluate(() => CSS.supports("color", "oklch(50% 0.1 30)"))) expect(colors.caption).toMatch(/^rgb/u);
  expect(colors.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(colors.border).toBe("1px");
});

test("packaged Creator dock reads the workspace and opens its project menu", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/__agent-ui/creator/workspace", route => route.fulfill({ json: { status: "none" } }));
  await page.goto(`${origin}dock-host.html`);
  await page.locator("#agent-ui-creator-dock button").click();
  const frame = page.frameLocator("#agent-ui-creator-frame");
  await expect(frame.locator(".creator-panel-empty[aria-busy=false]")).toBeVisible();
  await expect(frame.locator(".creator-panel-empty--error")).toHaveCount(0);
  await expect(frame.locator(".creator-workspace-browse")).toBeVisible();
  await frame.locator(".creator-workspace-trigger").click();
  await expect(frame.locator(".creator-workspace-menu")).toBeHidden();
  expect((await page.locator("#agent-ui-creator-frame").boundingBox())?.height).toBeGreaterThan(500);
  expect(errors).toEqual([]);
});

test("Creator controls retain colors and textarea rows without field-sizing", async ({ page }, info) => {
  await page.goto(`${origin}creator.html`);
  const input = page.getByRole("textbox", { name: "default rows" });
  await expect(input).toBeVisible();
  await expect(input).toHaveAttribute("rows", "3");
  await expect(page.getByRole("textbox", { name: "explicit rows" })).toHaveAttribute("rows", "2");
  const height = await input.evaluate(element => element.getBoundingClientRect().height);
  expect(height).toBeGreaterThanOrEqual(70);
  const background = await page.getByRole("button", { name: "submit" }).evaluate(element => getComputedStyle(element).backgroundColor);
  expect(background).not.toBe("rgba(0, 0, 0, 0)");
  await page.screenshot({ path: info.outputPath("creator-controls.png") });
});
