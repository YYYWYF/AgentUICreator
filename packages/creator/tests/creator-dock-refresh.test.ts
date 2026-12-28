// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installCreatorDock } from "../src/dock/creatorDock.js";
import { creatorDockMessages } from "../src/dock/messages.js";

afterEach(() => { document.body.replaceChildren(); sessionStorage.clear(); });

it("restores an expanded panel after Host replacement and preserves an explicit collapse", () => {
  const options = { creatorUrl: "http://127.0.0.1:47832", workspaceId: "project", messages: creatorDockMessages("zh-CN") };
  const controls = () => {
    const shadow = document.getElementById("agent-ui-creator-dock")!.shadowRoot!;
    return { toggle: shadow.querySelector("button")!, frame: shadow.querySelector("iframe")! };
  };
  let dispose = installCreatorDock(options);
  expect(controls().frame.hasAttribute("src")).toBe(false);
  controls().toggle.click();
  expect(controls().frame.hidden).toBe(false);
  dispose();
  dispose = installCreatorDock(options);
  expect(controls().frame.hidden).toBe(false);
  expect(controls().frame.src).toContain("workspace=project");
  controls().toggle.click(); dispose();
  dispose = installCreatorDock(options);
  expect(controls().frame.hidden).toBe(true);
  expect(controls().frame.hasAttribute("src")).toBe(false);
  dispose();
});

it("reads the page renderer on opening, ignoring conflicting versions and unbound pages", () => {
  const renderers = new Map([[1, { rendererPackageName: "react-dom", version: "18.3.1" }]]);
  vi.stubGlobal("__REACT_DEVTOOLS_GLOBAL_HOOK__", { renderers });
  const open = (workspaceId?: string) => {
    const dispose = installCreatorDock({ creatorUrl: "http://127.0.0.1:47832", workspaceId, messages: creatorDockMessages("zh-CN"), initiallyOpen: true });
    const frame = document.getElementById("agent-ui-creator-dock")!.shadowRoot!.querySelector("iframe")!;
    const params = new URL(frame.src).searchParams;
    dispose();
    return params.get("reactVersion");
  };
  try {
    expect(open()).toBeNull();
    expect(open("project")).toBe("18.3.1");
    renderers.set(2, { rendererPackageName: "react-dom", version: "19.1.1" });
    expect(open("project")).toBeNull();
    renderers.clear();
    vi.stubGlobal("React", { version: "17.0.2" });
    expect(open("project")).toBe("17.0.2");
  } finally { vi.unstubAllGlobals(); }
});

it("clears data-connecting and frame src when collapsed before preview handshake completes", () => {
  const events: string[] = [];
  const onConnecting = () => events.push("connecting");
  window.addEventListener("agent-ui:preview-connecting", onConnecting);
  const dispose = installCreatorDock({ creatorUrl: "http://127.0.0.1:47832", workspaceId: "project", messages: creatorDockMessages("zh-CN") });
  try {
    const host = document.getElementById("agent-ui-creator-dock")!;
    const toggle = host.shadowRoot!.querySelector("button")!;
    const frame = host.shadowRoot!.querySelector("iframe")!;
    toggle.click();
    expect(host.hasAttribute("data-connecting")).toBe(true);
    expect(frame.hasAttribute("src")).toBe(true);
    events.length = 0;
    toggle.click();
    expect(host.hasAttribute("data-connecting")).toBe(false);
    expect(frame.hasAttribute("src")).toBe(false);
    expect(events).toEqual(["connecting"]);
  } finally {
    window.removeEventListener("agent-ui:preview-connecting", onConnecting);
    dispose();
  }
});
