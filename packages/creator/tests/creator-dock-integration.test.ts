import { expect, it, vi } from "vitest";
import { creatorDockIntegration } from "../src/dock/integration.js";
import { createCreatorDockRsbuildPlugin } from "../src/dock/rsbuild.js";
import { createCreatorDockVitePlugin } from "../src/dock/vite.js";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";

it("injects a packaged classic script with project identity and no source paths", () => {
  const root = process.cwd();
  const integration = creatorDockIntegration({ projectRoot: root, creatorUrl: "http://127.0.0.1:48111", locale: "en-US" });
  expect(integration.workspaceId).toBe(createHash("sha256").update(realpathSync(root)).digest("hex"));
  expect(integration.script.attrs.src).toBe("http://127.0.0.1:48111/dock-client.js");
  expect(integration.script.attrs.type).toBeUndefined();
  expect(JSON.stringify(integration.script)).not.toContain(root);
  expect(integration.proxies["/__agent-ui/agent-proxy"]!.headers.origin).toBe("http://127.0.0.1:48111");
  expect(() => creatorDockIntegration({ creatorUrl: "file:///C:/Creator" })).toThrow("CREATOR_DOCK_URL_INVALID");
});

it("Vite applies the dock and proxy only to the dev server", () => {
  const plugin = createCreatorDockVitePlugin({ projectRoot: process.cwd() });
  expect(plugin.apply).toBe("serve");
  const config = plugin.config as (config: object) => { server: { proxy: object } };
  const transform = plugin.transformIndexHtml as unknown as () => Array<{ attrs: object; injectTo: string }>;
  expect(config({}).server.proxy).toHaveProperty("/__agent-ui/mock");
  expect(transform()[0]!.injectTo).toBe("body");
  expect(transform()[0]!.attrs).toMatchObject({
    src: "/__agent-ui/creator-dock/client.js",
    "data-creator-url": "http://127.0.0.1:47832",
  });
  expect(transform()[0]!.attrs).not.toHaveProperty("data-creator-status");
});

it("Rsbuild injects after dev startup and omits the dock during production build", () => {
  const plugin = createCreatorDockRsbuildPlugin({ projectRoot: process.cwd() });
  type API = Parameters<typeof plugin.setup>[0];
  let start!: () => void;
  let build!: () => void;
  let close!: () => void;
  let modify!: Parameters<API["modifyHTMLTags"]>[0];
  let config!: Parameters<API["modifyRsbuildConfig"]>[0];
  plugin.setup({
    onBeforeStartDevServer: callback => { start = callback; },
    onBeforeBuild: callback => { build = callback; },
    onCloseDevServer: callback => { close = callback; },
    modifyHTMLTags: callback => { modify = callback; },
    modifyRsbuildConfig: callback => { config = callback; },
  });
  const existing = { html: { crossorigin: "anonymous" }, server: { proxy: { "/existing": "http://existing.test" } } };
  config(existing);
  expect(existing.server.proxy).toHaveProperty("/existing");
  expect(existing.html.crossorigin).toBe("anonymous");
  expect(existing.server.proxy).toHaveProperty("/__agent-ui/creator-dock/client.js", {
    target: "http://127.0.0.1:47832", changeOrigin: true,
    headers: { origin: "http://127.0.0.1:47832" },
    pathRewrite: { "^/__agent-ui/creator-dock/client\\.js": "/dock-client.js" },
  });
  const arrayConfig = { server: { proxy: [{ pathFilter: "/existing", target: "http://existing.test" }] } };
  config(arrayConfig);
  expect(arrayConfig.server.proxy).toHaveLength(6);
  expect(arrayConfig.server.proxy[1]!.pathFilter).toBe("/__agent-ui/agent-proxy");
  expect(arrayConfig.server.proxy[5]).toMatchObject({
    pathFilter: "/__agent-ui/creator-dock/client.js",
    target: "http://127.0.0.1:47832",
    headers: { origin: "http://127.0.0.1:47832" },
  });
  const tags = { headTags: [], bodyTags: [] };
  expect(modify(tags).bodyTags).toHaveLength(0);
  start();
  expect(modify(tags).bodyTags).toHaveLength(1);
  expect(modify(tags).bodyTags[0]!.attrs).toMatchObject({
    src: "/__agent-ui/creator-dock/client.js",
    "data-creator-url": "http://127.0.0.1:47832",
    "data-creator-workspace": creatorDockIntegration({ projectRoot: process.cwd() }).workspaceId,
  });
  expect(tags.bodyTags).toHaveLength(0);
  build();
  expect(modify(tags).bodyTags).toHaveLength(0);
  start(); close();
  expect(modify(tags).bodyTags).toHaveLength(0);
});


it("Vite passes the removed status route through without probing Creator", async () => {
  const plugin = createCreatorDockVitePlugin({ projectRoot: process.cwd() });
  (plugin.config as Function)({});
  let middleware!: Function;
  (plugin.configureServer as Function)({ config: {}, middlewares: { use: (handler: Function) => { middleware = handler; } } });
  const fetchStatus = vi.fn();
  vi.stubGlobal("fetch", fetchStatus);
  try {
    const response = { setHeader: vi.fn(), end: vi.fn() };
    const next = vi.fn();
    await middleware({ url: "/__agent-ui/creator-dock/status", method: "GET" }, response, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(fetchStatus).not.toHaveBeenCalled();
    expect(response.end).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it("lets the restarted Vite server reload the Dock instead of reloading during undo", () => {
  const plugin = createCreatorDockVitePlugin();
  const watcher = new EventEmitter();
  const configure = plugin.configureServer as unknown as (server: object) => void;
  const update = plugin.hotUpdate as unknown as () => unknown;
  const server = { config: { configFile: "C:/平台 Host/vite.config.ts" }, watcher, middlewares: { use: vi.fn() } };
  vi.useFakeTimers();
  try {
    configure(server);
    watcher.emit("all", "change", "C:/平台 Host/src/main.tsx");
    expect(update()).toBeUndefined();
    watcher.emit("all", "change", "C:\\平台 Host\\vite.config.ts");
    expect(update()).toEqual([]);
    vi.advanceTimersByTime(5_001);
    expect(update()).toBeUndefined();
    watcher.emit("all", "change", server.config.configFile);
    expect(update()).toEqual([]);
    configure({ ...server, watcher: new EventEmitter() });
    expect(update()).toBeUndefined();
  } finally { vi.useRealTimers(); }
});
