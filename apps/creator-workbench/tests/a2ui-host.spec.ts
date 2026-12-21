import { expect, test, type Locator } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { handleUIOperatorRequest, installOfficialAgentUIResource, planPluginSourceSync } from "@za38.03/agent-ui-creator/project/dev";
import { seedOwnedA2ui } from "../../../packages/creator/operator/tests/support/owned-a2ui.js";
import { createConnectionHostFixture } from "./support/agent-connection-host.js";

type A2uiRun = {
  threadId: string;
  runId: string;
  forwardedProps?: { a2uiAction?: { userAction?: { name: string; context?: unknown } } };
};

async function send(input: Locator, button: Locator, message: string) {
  await input.fill(message);
  await button.click();
}

test("official A2UI demos confirm an order, save edited values and keep the old receipt readable", async ({ page }) => {
  const preview = await createConnectionHostFixture({
    prepareHost: async root => { await installOfficialAgentUIResource(root, "a2ui"); },
  });
  const runs: A2uiRun[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (request.method() === "POST" && request.url() === `${preview.hostOrigin}__agent-ui/mock`) {
      runs.push(request.postDataJSON() as A2uiRun);
    }
  });
  try {
    let failFirstSave = true;
    await page.route(`${preview.hostOrigin}__agent-ui/mock`, async route => {
      const request = route.request();
      if (request.method() === "POST" && failFirstSave &&
          (request.postDataJSON() as A2uiRun).forwardedProps?.a2uiAction?.userAction?.name === "save_trip") {
        failFirstSave = false;
        await route.fulfill({ status: 500, body: "Temporary mock failure" });
      } else await route.fallback();
    });
    await page.route(`${preview.creatorOrigin}__agent-ui/creator/workspace`, route => route.fulfill({ json: {
      status: "ready", workspace: { id: preview.workspaceId, name: "A2UI demo", displayPath: preview.hostRoot },
      project: { mode: "platform", sourceRoot: "src/agent-ui" }, runtime: { status: "ready" },
    } }));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(preview.creatorOrigin);
    const host = page.frameLocator('iframe[title="Host Application"]');
    const input = host.locator(".aui-composer-root").getByRole("textbox");
    await expect(input).toBeEditable({ timeout: 45_000 });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "连接 Agent", exact: true }).click();
    await page.getByRole("button", { name: "使用示例 Agent", exact: true }).click();
    await expect(page.getByText("当前使用：示例 Agent（Mock）", { exact: false })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "返回对话", exact: true }).click();
    const sendButton = host.locator(".aui-composer-send");
    const select = async (scenarioId: string) => {
      const response = await page.request.post(`${preview.creatorOrigin}__agent-ui/creator/mock/select`, {
        data: { scenarioId, speed: 0 },
      });
      expect(response.ok(), await response.text()).toBe(true);
    };

    await select("a2ui-interactive-order");
    await send(input, sendButton, "查看订单");
    const confirm = host.getByRole("button", { name: "确认", exact: true });
    await confirm.click();
    await expect(host.getByText("订单已确认 ✓", { exact: true })).toBeVisible();
    await expect(confirm).toBeDisabled();
    expect(runs[1]?.threadId).toBe(runs[0]?.threadId);
    expect(runs[1]?.forwardedProps?.a2uiAction?.userAction?.name).toBe("confirm_order");

    await select("a2ui-form-controls");
    await send(input, sendButton, "填写行程");
    await host.getByRole("textbox", { name: "姓名", exact: true }).fill("回归旅客");
    const departure = host.getByLabel("出发日期", { exact: true });
    await departure.fill("2027-01-18");
    await departure.press("Tab");
    await host.getByRole("radio", { name: "个人", exact: true }).check();
    await host.getByRole("radio", { name: "首尔", exact: true }).check();
    await host.getByRole("checkbox", { name: "机场接送", exact: true }).uncheck();
    const choices = host.locator('.agent-ui-a2ui label > :is(input[type="radio"], input[type="checkbox"])');
    await expect(choices).toHaveCount(5);
    const offsets = await choices.evaluateAll(inputs => inputs.map(input => {
      const label = input.closest("label")!;
      const firstLine = label.getBoundingClientRect().top + parseFloat(getComputedStyle(label).lineHeight) / 2;
      const box = input.getBoundingClientRect();
      return Math.abs(box.top + box.height / 2 - firstLine);
    }));
    expect(Math.max(...offsets)).toBeLessThan(1);
    const save = host.getByRole("button", { name: "保存", exact: true });
    await save.click();
    await expect.poll(() => failFirstSave).toBe(false);
    await expect(save).toBeEnabled();
    await expect(host.getByRole("textbox", { name: "姓名", exact: true })).toHaveValue("回归旅客");
    await save.click();
    const receipt = host.locator('[data-aui="card"]').filter({ hasText: "行程偏好已保存" });
    const raw = receipt.getByRole("tab", { name: "查看原始提交数据" });
    await expect(receipt.getByRole("tabpanel")).toContainText("个人出行 · 首尔");
    await expect(receipt.locator("code")).toBeHidden();
    await raw.click();
    const context = runs[4]?.forwardedProps?.a2uiAction?.userAction?.context;
    expect(runs[3]?.forwardedProps?.a2uiAction?.userAction?.context).toEqual(context);
    expect(context).toEqual({ preferences: {
      name: "回归旅客", tripType: "personal", destination: "seoul", departure: "2027-01-18", transfer: false,
    } });
    expect(JSON.parse(await receipt.locator("code").innerText())).toEqual(context);
    await receipt.getByRole("tab", { name: "保存摘要" }).click();

    await select("simple-chat");
    await send(input, sendButton, "继续聊天");
    await expect(host.getByText("你好，这是一个纯文本流式回复。", { exact: true })).toBeVisible();
    await expect(save).toBeDisabled();
    await raw.click();
    await expect(receipt.locator("code")).toBeVisible();
    expect(JSON.parse(await receipt.locator("code").innerText())).toEqual(context);
    expect(runs).toHaveLength(6);
    expect(errors).toEqual([]);
  } finally { await preview.close(); }
});

const customOperations = [
  { version: "v0.9", createSurface: { surfaceId: "review" } },
  { version: "v0.9", updateComponents: { surfaceId: "review", components: [
    { id: "root", component: "Card", title: "Custom A2UI review", children: ["badge", "note"] },
    { id: "note", component: "Text", text: "Original[^a] and repeated[^a].\n\n[^a]: Original note" },
    { id: "badge", component: "OrderBadge", status: "paid", action: { name: "acknowledge" } },
  ] } },
];

const receiptOperations = [
  { version: "v0.9", createSurface: { surfaceId: "saved-trip" } },
  { version: "v0.9", updateComponents: { surfaceId: "saved-trip", components: [
    { id: "root", component: "Card", title: "Saved trip receipt", children: ["local-section", "old-save"] },
    { id: "local-section", component: "LocalSection", child: "tabs" },
    { id: "tabs", component: "Tabs", tabs: [{ title: "Summary", child: "summary" }, { title: "Raw data", child: "raw" }] },
    { id: "summary", component: "Text", text: "Saved trip to Seoul" },
    { id: "raw", component: "Column", children: ["badge", "json"] },
    { id: "badge", component: "OrderBadge", status: "paid" },
    { id: "json", component: "Text", text: '```json\n{"destination":"seoul"}\n```' },
    { id: "old-save", component: "Button", label: "Old save", action: "save_trip" },
  ] } },
];

const reviewFollowUpOperations = [
  { version: "v0.9", createSurface: { surfaceId: "review-follow-up" } },
  { version: "v0.9", updateComponents: { surfaceId: "review-follow-up", components: [
    { id: "root", component: "Card", child: "button" },
    { id: "button", component: "Button", label: "Review later", action: "review_later" },
  ] } },
];

const withdrawnOperations = [
  { version: "v0.9", createSurface: { surfaceId: "withdrawn" } },
  { version: "v0.9", updateComponents: { surfaceId: "withdrawn", components: [
    { id: "root", component: "Button", label: "Withdrawn action", action: "withdrawn" },
  ] } },
];

for (const ownership of ["npm", "project source"] as const) {
  test(`${ownership}: custom A2UI and Host present coexist, and restored cards stay read-only`, async ({ page }) => {
    const preview = await createConnectionHostFixture({
      projectChecks: ownership === "project source",
      prepareHost: async root => {
        await installOfficialAgentUIResource(root, "a2ui");
        const wrapper = path.join(root, "src/agent-ui/plugins/a2ui/index.tsx");
        const generatedWrapper = await readFile(wrapper, "utf8");
        expect(generatedWrapper).toContain("A2uiPlugin as Implementation");
        expect(generatedWrapper).not.toContain("./style.css");
        await writeFile(wrapper, `import { useState, type ComponentProps, type ReactNode } from "react";
          import { A2uiPlugin as Implementation, a2uiSchema, defineA2uiComponent } from "@za38.03/agent-ui-plugins/a2ui";
          const components = { OrderBadge: defineA2uiComponent({
            description: "Order status",
            properties: a2uiSchema.strictObject({ status: a2uiSchema.enum(["paid", "pending"]) }),
            render: ({ status }, { submit }) => <><input aria-label="Badge note" disabled={!submit} /><button onClick={submit} disabled={!submit}>{status}</button></>,
          }), LocalSection: defineA2uiComponent({ description: "Local card controls", properties: a2uiSchema.strictObject({}),
            render: ({ children }) => <LocalSection>{children}</LocalSection>,
          }) };
          function LocalSection({ children }: { children?: ReactNode }) {
            const [open, setOpen] = useState(false);
            return <section><button type="button" onClick={() => setOpen(value => !value)}>Local details</button>{open && <p>Local details opened</p>}{children}</section>;
          }
          export function A2uiPlugin(props: ComponentProps<typeof Implementation>) { return <Implementation {...props} components={components} />; }
        `);
        const plan = await handleUIOperatorRequest({ operation: "plan_plugin_source_takeover", input: { pluginId: "a2ui" } }, root);
        expect(plan).toMatchObject({ ok: false, error: { code: "PLUGIN_SOURCE_UNAVAILABLE" } });
        if (ownership === "project source") {
          await seedOwnedA2ui(root);
          expect(await readFile(wrapper, "utf8")).toContain('from "./source/index"');
          const rendererPath = path.join(root, "src/agent-ui/plugins/a2ui/source/adapters/renderer.ts");
          const renderer = await readFile(rendererPath, "utf8");
          expect(renderer).toContain("function createA2uiRenderer");
          await writeFile(rendererPath, renderer.replace("'data-aui': 'root'", "'data-aui': 'root', 'data-project-renderer': 'a2ui'"));
          const inspected = await handleUIOperatorRequest({ operation: "inspect_ui_project", input: {} }, root);
          expect(inspected, JSON.stringify(inspected)).toMatchObject({ ok: true });
          expect(JSON.stringify(inspected)).not.toContain("SOURCE_OWNED_PLUGIN_INCOMPATIBLE");
          expect((await planPluginSourceSync(root, { pluginId: "a2ui" })).recommendations).toEqual([]);
        }
        await writeFile(path.join(root, "src/main.tsx"), `import { useState } from "react";
          import { createRoot } from "react-dom/client";
          import { Agent } from "./agent-ui";
          import "./host.css";
          const list = [
            { id: "saved-review", title: "Saved A2UI review" },
            { id: "saved-receipt", title: "Saved A2UI receipt" },
          ];
          const conversationDataSource = {
            list: async () => list,
            get: async (id: string) => {
              const item = list.find(item => item.id === id);
              if (!item) throw Error("Unknown conversation");
              const toolCallId = id === "saved-review" ? "a2ui:review" : "a2ui:saved-trip";
              const operations = id === "saved-review" ? ${JSON.stringify(customOperations)} : ${JSON.stringify(receiptOperations)};
              return { ...item, history: { format: "langchain" as const, messages: [
                { type: "ai", id: "saved-card", content: "", tool_calls: [{ id: toolCallId, name: "present", args: {} }] },
                { type: "tool", id: "saved-artifact", name: "present", tool_call_id: toolCallId, content: "", artifact: { a2ui: operations } },
              ] } };
            },
            delete: async () => {},
          };
          function App() {
            const [revision, setRevision] = useState(0);
            const [locale, setLocale] = useState<"zh-CN" | "en-US">("zh-CN");
            const toolkit = { present: { type: "backend", render: () => <p>Host present stays installed {revision}</p> } } as const;
            return <><button onClick={() => setRevision(value => value + 1)}>Rebuild toolkit</button>
              <button onClick={() => setLocale("en-US")}>Switch to English</button>
              <Agent locale={locale} onLocaleChange={setLocale} endpoint="/a2ui-test" toolkit={toolkit} conversationDataSource={conversationDataSource} /></>;
          }
          createRoot(document.getElementById("root")!).render(<App />);
        `);
      },
    });
    const runs: A2uiRun[] = [];
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.route(`${preview.hostOrigin}a2ui-test`, async route => {
        const input = route.request().postDataJSON() as A2uiRun;
        runs.push(input);
        const identity = { threadId: input.threadId, runId: input.runId };
        const events = input.forwardedProps?.a2uiAction ? [
          { type: "TEXT_MESSAGE_START", messageId: "reply", role: "assistant" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "reply", delta: "Acknowledged" },
          { type: "TEXT_MESSAGE_END", messageId: "reply" },
        ] : [
          { type: "TEXT_MESSAGE_START", messageId: "answer", role: "assistant" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "answer", delta: "Review these cards" },
          { type: "TEXT_MESSAGE_END", messageId: "answer" },
          { type: "TOOL_CALL_START", toolCallId: "host-card", toolCallName: "present", parentMessageId: "answer" },
          { type: "TOOL_CALL_ARGS", toolCallId: "host-card", delta: "{}" },
          { type: "TOOL_CALL_END", toolCallId: "host-card" },
          { type: "TOOL_CALL_RESULT", toolCallId: "host-card", messageId: "result", role: "tool", content: "Host card ready" },
          { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "live-a2ui", replace: true, content: { a2ui_operations: customOperations } },
          { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "second-a2ui", replace: true, content: { a2ui_operations: reviewFollowUpOperations } },
          { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "withdrawn-a2ui", replace: true, content: { a2ui_operations: withdrawnOperations } },
          { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "withdrawn-a2ui", replace: true, content: { a2ui_operations: [] } },
          { type: "TEXT_MESSAGE_START", messageId: "recap", role: "assistant" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "recap", delta: "End of review" },
          { type: "TEXT_MESSAGE_END", messageId: "recap" },
        ];
        const stream = [{ type: "RUN_STARTED", ...identity }, ...events, { type: "RUN_FINISHED", ...identity }];
        await route.fulfill({ contentType: "text/event-stream", body: stream.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") });
      });
      await page.goto(preview.hostOrigin);
      await send(page.locator(".aui-composer-root").getByRole("textbox"), page.locator(".aui-composer-send"), "Show both");
      await expect(page.getByText("End of review", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Review later" })).toBeEnabled();
      const localCard = page.locator('[data-project-renderer="a2ui"]').filter({ hasText: "Custom A2UI review" });
      await expect(localCard).toHaveCount(ownership === "project source" ? 1 : 0);
      await expect(page.getByRole("button", { name: "Withdrawn action" })).toHaveCount(0);
      const hostGroup = page.getByRole("button", { name: /1 次工具调用/ });
      const hostCard = page.getByText("Host present stays installed");
      await expect(hostCard.or(hostGroup).first()).toBeVisible();
      if (!await hostCard.isVisible()) await hostGroup.click();
      await expect(page.getByText("Host present stays installed")).toBeVisible();
      await page.getByRole("textbox", { name: "Badge note" }).fill("Unsaved note");
      const notes = page.locator(".agent-ui-a2ui [data-footnotes]");
      await expect(notes.locator("h2")).toHaveText("脚注");
      await expect(notes.locator("[data-footnote-backref]").first()).toHaveAttribute("aria-label", "返回引用 1");
      await expect(notes.locator("[data-footnote-backref]").last()).toHaveAttribute("aria-label", "返回引用 1-2");
      await page.getByRole("button", { name: "Switch to English" }).click();
      await expect(notes.locator("h2")).toHaveText("Footnotes");
      await expect(notes.locator("[data-footnote-backref]").last()).toHaveAttribute("aria-label", "Back to reference 1-2");
      await expect(notes).toContainText("Original note");
      await page.getByRole("button", { name: "Rebuild toolkit" }).click();
      await expect(page.getByText("Host present stays installed 1")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Badge note" })).toHaveValue("Unsaved note");
      await page.getByRole("button", { name: "paid", exact: true }).dblclick();
      await expect(page.getByText("Acknowledged")).toBeVisible();
      expect(runs[1]?.forwardedProps?.a2uiAction?.userAction?.name).toBe("acknowledge");

      await page.reload();
      await page.getByText("Saved A2UI review", { exact: true }).click();
      await expect(page.getByText("Custom A2UI review")).toBeVisible();
      await expect(page.getByRole("button", { name: "paid", exact: true })).toBeDisabled();
      await expect(page.getByRole("textbox", { name: "Badge note" })).toBeDisabled();
      await page.getByText("Saved A2UI receipt", { exact: true }).click();
      const receipt = page.locator('[data-aui="card"]').filter({ hasText: "Saved trip receipt" });
      await expect(receipt.getByRole("tabpanel")).toHaveText("Saved trip to Seoul");
      await expect(receipt.getByRole("button", { name: "Old save" })).toBeDisabled();
      await receipt.getByRole("button", { name: "Local details", exact: true }).click();
      await expect(receipt.getByText("Local details opened", { exact: true })).toBeVisible();
      await receipt.getByRole("tab", { name: "Summary" }).press("ArrowRight");
      await expect(receipt.getByRole("tab", { name: "Raw data" })).toHaveAttribute("aria-selected", "true");
      await expect(receipt.getByRole("tabpanel").locator("code")).toHaveText('{"destination":"seoul"}');
      await expect(receipt.getByRole("textbox", { name: "Badge note" })).toBeDisabled();
      expect(runs).toHaveLength(2);
      expect(errors).toEqual([]);
    } finally { await preview.close(); }
  });
}

test("A2UI cannot cancel a pending question or bypass an interrupt", async ({ page }) => {
  const preview = await createConnectionHostFixture({
    prepareHost: async root => {
      await installOfficialAgentUIResource(root, "a2ui");
      await installOfficialAgentUIResource(root, "ask-user-question");
      await writeFile(path.join(root, "src/main.tsx"), `
        import { createRoot } from "react-dom/client";
        import { Agent } from "./agent-ui";
        import "./host.css";
        createRoot(document.getElementById("root")!).render(<Agent endpoint="/pending-test" />);
      `);
    },
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let requests = 0;
  try {
    await page.goto(preview.hostOrigin);
    await page.route(`${preview.hostOrigin}pending-test`, async route => {
      const { threadId, runId } = route.request().postDataJSON() as A2uiRun;
      requests++;
      const question = { steps: [{
        id: "area", question: "Select a region", selectionMode: "single", minSelections: 1, maxSelections: 1,
        options: [{ id: "east", label: "East" }, { id: "west", label: "West" }],
      }] };
      const events = [
        { type: "RUN_STARTED", threadId, runId },
        { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "display", replace: true,
          content: { a2ui_operations: reviewFollowUpOperations } },
        ...(requests === 1 ? [
          { type: "TOOL_CALL_START", toolCallId: "pick", toolCallName: "ask_user_question" },
          { type: "TOOL_CALL_ARGS", toolCallId: "pick", delta: JSON.stringify(question) },
          { type: "TOOL_CALL_END", toolCallId: "pick" },
          { type: "RUN_FINISHED", threadId, runId },
        ] : [
          { type: "RUN_FINISHED", threadId, runId, outcome: { type: "interrupt", interrupts: [{ id: "approval", reason: "confirm" }] } },
        ]),
      ];
      await route.fulfill({ contentType: "text/event-stream", body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") });
    });
    for (const turn of [1, 2]) {
      if (turn === 2) await page.reload();
      await send(page.locator(".aui-composer-root").getByRole("textbox"), page.locator(".aui-composer-send"), "Review");
      const card = page.getByRole("button", { name: "Review later" });
      if (turn === 1) await expect(page.getByText("Select a region")).toBeVisible();
      await expect(card).toBeDisabled();
      await card.dispatchEvent("click");
      if (turn === 1) await expect(page.getByText("East", { exact: true })).toBeVisible();
      expect(requests).toBe(turn);
    }
    expect(errors).toEqual([]);
  } finally { await preview.close(); }
});

test("npm overrides share live bindings with the original controls without source takeover", async ({ page }) => {
  const preview = await createConnectionHostFixture({
    projectChecks: true,
    prepareHost: async root => {
      await installOfficialAgentUIResource(root, "a2ui");
      const directory = path.join(root, "src/agent-ui/plugins/a2ui");
      const inspection = await handleUIOperatorRequest({ operation: "inspect_ui_plugin", input: { pluginId: "a2ui" } }, root);
      expect(inspection).toMatchObject({ ok: true, result: { application: {
        implementationOwnership: "npm", takeoverAvailable: false, implementationBoundary: expect.stringContaining("components"),
      } } });
      await expect(readFile(path.join(directory, "source/index.tsx"))).rejects.toMatchObject({ code: "ENOENT" });
      await writeFile(path.join(directory, "index.tsx"), `
        import { A2uiPlugin as Implementation, type A2uiPluginProps, type A2uiComponents, type A2uiStandardProps } from "@za38.03/agent-ui-plugins/a2ui";
        function Input({ label, defaultElement, value, onChange, disabled }: A2uiStandardProps["TextField"]) {
          if (label === "Original") return defaultElement;
          return <input aria-label={label} value={value} disabled={disabled} onChange={e => onChange(e.currentTarget.value)} />;
        }
        const components = {
          TextField: Input,
          Button: ({ label, onClick, disabled, defaultElement }) => label === "Original save" ? defaultElement :
            <button type="button" disabled={disabled} onClick={onClick} data-project-button>{label}</button>,
          Card: ({ defaultElement }) => <article data-project-card>{defaultElement}</article>,
        } satisfies A2uiComponents;
        export function A2uiPlugin(props: A2uiPluginProps) {
          return <Implementation {...props} components={components} />;
        }
      `);
      await writeFile(path.join(root, "src/main.tsx"), `
        import { createRoot } from "react-dom/client";
        import { Agent } from "./agent-ui";
        import "./host.css";
        createRoot(document.getElementById("root")!).render(<Agent endpoint="/override-test" />);
      `);
    },
  });
  const runs: A2uiRun[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.route(`${preview.hostOrigin}override-test`, async route => {
      const request = route.request().postDataJSON() as A2uiRun;
      runs.push(request);
      const { threadId, runId } = request;
      const context = { one: { path: "/one" }, two: { path: "/two" } };
      const components = [
        { id: "root", component: "Card", children: ["one", "two", "mirror", "project", "original"] },
        { id: "one", component: "TextField", label: "Project", text: context.one },
        { id: "two", component: "TextField", label: "Original", text: context.two },
        { id: "mirror", component: "Text", text: context.one },
        { id: "project", component: "Button", label: "Project save", action: { name: "project", context } },
        { id: "original", component: "Button", label: "Original save", action: { name: "original", context } },
      ];
      const events = [
        { type: "RUN_STARTED", threadId, runId },
        ...(request.forwardedProps?.a2uiAction ? [
          { type: "TEXT_MESSAGE_START", role: "assistant", messageId: "done" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "done", delta: "Saved" },
          { type: "TEXT_MESSAGE_END", messageId: "done" },
        ] : [
          { type: "ACTIVITY_SNAPSHOT", activityType: "a2ui-surface", messageId: "editing", replace: true,
            content: { a2ui_operations: [
              { version: "v0.9", createSurface: { surfaceId: "editing" } },
              { version: "v0.9", updateComponents: { surfaceId: "editing", components } },
              { version: "v0.9", updateDataModel: { surfaceId: "editing", path: "/", contents: { one: "Old", two: "Second" } } },
            ] } },
        ]),
        { type: "RUN_FINISHED", threadId, runId, outcome: { type: "success" } },
      ];
      await route.fulfill({ contentType: "text/event-stream", body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") });
    });
    for (const target of ["project", "original"]) {
      await page.goto(preview.hostOrigin);
      await send(page.locator(".aui-composer-root").getByRole("textbox"), page.locator(".aui-composer-send"), "Open form");
      const card = page.locator("[data-project-card]");
      const custom = card.getByRole("textbox", { name: "Project" });
      const original = card.getByRole("textbox", { name: "Original" });
      await expect(custom).toHaveValue("Old");
      await custom.fill("Edited");
      await expect(card.getByText("Edited", { exact: true })).toBeVisible();
      await original.fill("Updated");
      const button = card.locator("[data-project-button]");
      await expect(button).toBeEnabled();
      await (target === "project" ? button : card.getByRole("button", { name: "Original save" })).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
      expect(runs.at(-1)?.forwardedProps?.a2uiAction?.userAction).toMatchObject({
        name: target, sourceComponentId: target, surfaceId: "editing", context: { one: "Edited", two: "Updated" },
      });
      await expect(button).toBeDisabled();
      await expect(custom).toBeDisabled();
    }
    expect(runs).toHaveLength(4);
    expect(errors).toEqual([]);
  } finally { await preview.close(); }
});
