// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect } from "react";
import { resolveConfig } from "../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/config";
import { dispatchAgentUIEvent } from "../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/events";
import type { AgentUIConfig } from "../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/config";
import { createAgentUIElement, type AgentUIHostElement as AgentUIElement } from "../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/host";
const calls = vi.hoisted(() => ({ mounted: 0, unmounted: 0, configs: [] as AgentUIConfig[] }));
const TestRoot = ({ config }: { config: AgentUIConfig }) => {
  calls.configs.push(config);
  useEffect(() => { calls.mounted++; return () => { calls.unmounted++; }; }, []);
  return createElement("div", { "data-shell": true });
};
let preRegistered: AgentUIElement;
beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  preRegistered = document.createElement("agent-ui") as AgentUIElement;
  preRegistered.config = { endpoint: "/pre-registered" };
  document.body.append(preRegistered);
  await act(async () => { customElements.define("agent-ui", createAgentUIElement({ Root: TestRoot, styles: "" })); });
});
afterEach(async () => { await act(async () => { document.body.replaceChildren(); }); });
async function mount(config?: AgentUIConfig) {
  const element = document.createElement("agent-ui");
  element.setAttribute("endpoint", "/test-agent");
  if (config) element.config = config;
  await act(async () => { document.body.append(element); });
  return element;
}
describe("host bridge lifecycle", () => {
  it("upgrades a property assigned before registration", () => {
    expect(preRegistered.config.endpoint).toBe("/pre-registered");
    expect(preRegistered.shadowRoot?.querySelector("[data-shell]")).not.toBeNull();
  });
  it("preserves optional request callbacks supplied through config properties", async () => {
    const beforeRequest = vi.fn(async () => ({ threadId: "business" }));
    const element = await mount({ beforeRequest });
    expect(calls.configs.at(-1)?.beforeRequest).toBe(beforeRequest);
    expect(element.config.beforeRequest).toBe(beforeRequest);
    expect(resolveConfig({ agents: [{ agentId: "one", beforeRequest }] }, {}).agents?.[0]?.beforeRequest).toBe(beforeRequest);
    expect(() => resolveConfig({ beforeRequest: "invalid" as unknown as NonNullable<AgentUIConfig["beforeRequest"]> }, {})).toThrow("AGENT_UI_INVALID_BEFORE_REQUEST");
    expect(() => resolveConfig({ agents: [{ agentId: "one", beforeRequest: "invalid" as unknown as NonNullable<AgentUIConfig["beforeRequest"]> }] }, {})).toThrow("AGENT_UI_INVALID_AGENTS");
  });
  it("accepts multiple explicit assistant endpoints and rejects ambiguous identities", () => {
    const agents = [
      { agentId: "a", endpoint: "/a", threadId: "same" },
      { agentId: "b", endpoint: "/b", threadId: "same" },
    ];
    const resolved = resolveConfig({ agents: agents.map(agent => ({ ...agent, hidden: agent.agentId !== "b" })) }, {});
    expect(resolved).toMatchObject({ agents: [{ agentId: "a", hidden: true }, { agentId: "b", hidden: false }] });
    expect(resolved.endpoint).toBeUndefined();
    expect(() => resolveConfig({ agents: [{ ...agents[0]!, hidden: "yes" as unknown as boolean }] }, {})).toThrow("AGENT_UI_INVALID_AGENTS");
    expect(() => resolveConfig({ agents: [agents[0]!, agents[0]!] }, {})).toThrow("AGENT_UI_INVALID_AGENTS");
    expect(() => resolveConfig({ agents: [] }, {})).toThrow("AGENT_UI_INVALID_AGENTS");
  });
  it("initializes border and ring properties even with project-supplied styles", async () => {
    const { createAgentUIElement } = await import("../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/host");
    const Element = createAgentUIElement({ Root: () => null, styles: ".custom { color: red; }" });
    customElements.define("agent-ui-custom-styles", Element);
    const element = new Element();
    const css = element.shadowRoot!.querySelector("style")!.textContent!;
    expect(css).toContain("@layer properties");
    expect(css).toContain("--tw-border-style: solid");
    expect(css).toContain("--tw-ring-offset-shadow: 0 0 #0000");
    expect(css).toContain(".agent-ui-bridge-mount *::before");
    expect(css).toContain(".custom { color: red; }");
    expect(document.head.textContent).not.toContain("--tw-border-style");
  });
  it("isolates mounts, coalesces configuration and reconnects after unmount", async () => {
    const element = await mount();
    const other = await mount({ endpoint: "/other" });
    const before = calls.mounted;
    await act(async () => {
      element.setAttribute("endpoint", "/attribute");
      element.config = { endpoint: "/property", locale: "zh-CN" };
    });
    expect(calls.configs.at(-1)?.endpoint).toBe("/property");
    expect(other.config.endpoint).toBe("/other");
    expect(calls.mounted).toBe(before);
    expect(element.querySelector("[data-shell]")).toBeNull();
    const unmounted = calls.unmounted;
    await act(async () => { element.remove(); });
    expect(calls.unmounted).toBe(unmounted + 1);
    await act(async () => { document.body.append(element); });
    expect(calls.mounted).toBe(before + 1);
  });
  it("disposes even when config changes while disconnected", async () => {
    const element = await mount();
    const unmounted = calls.unmounted;
    await act(async () => { element.remove(); element.config = { endpoint: "/detached" }; });
    expect(calls.unmounted).toBe(unmounted + 1);
    await act(async () => { document.body.append(element); });
    expect(calls.configs.at(-1)?.endpoint).toBe("/detached");
  });
  it("retains the session for a synchronous DOM move", async () => {
    const element = await mount();
    const before = calls.mounted;
    const unmounted = calls.unmounted;
    await act(async () => { element.remove(); document.body.append(element); });
    expect(calls.mounted).toBe(before);
    expect(calls.unmounted).toBe(unmounted);
  });
  it("reports bad configuration without replacing the current render", async () => {
    const element = await mount();
    const listener = vi.fn();
    element.addEventListener("agent-error", listener);
    await act(async () => { element.setAttribute("locale", "bad-locale"); });
    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0]![0] as CustomEvent).detail.code).toBe("AGENT_UI_CONFIG_ERROR");
    expect(element.shadowRoot?.querySelector("[data-shell]")).not.toBeNull();
  });
  it.each([
    ["thread-change", { threadId: "thread-2" }],
    ["theme-change", { theme: "dark" }],
  ] as const)("sends composed bubbling %s events to the Host", async (name, detail) => {
    const element = await mount();
    const listener = vi.fn();
    document.body.addEventListener(name, listener, { once: true });
    dispatchAgentUIEvent(element, name, detail);
    const event = listener.mock.calls[0]![0] as CustomEvent;
    expect(event.detail).toEqual(detail);
    expect(event.bubbles && event.composed).toBe(true);
  });
});
it("property config takes precedence over attributes and rejects invalid values", () => {
  const attrs = { endpoint: "/attribute", locale: "zh-CN", theme: "dark", "thread-id": null };
  expect(resolveConfig({ endpoint: "/property", theme: "light" }, attrs)).toMatchObject({ endpoint: "/property", locale: "zh-CN", theme: "light" });
  expect(() => resolveConfig({}, { ...attrs, theme: "invalid" })).toThrow();
});

it("uses the producer defaults without overriding explicit Host presentation", async () => {
  const { createAgentUIElement } = await import("../resources/registry/items/integration/web-component-bridge/files/integrations/web-component-bridge/host");
  const received: AgentUIConfig[] = [];
  const Element = createAgentUIElement({ Root: ({ config }) => { received.push(config); return null; }, styles: "",
    defaults: { locale: "en-US" } });
  customElements.define("agent-ui-producer-defaults", Element);
  const element = new Element();
  element.setAttribute("endpoint", "/producer-agent");
  await act(async () => { document.body.append(element); });
  expect(received.at(-1)).toMatchObject({ locale: "en-US", theme: undefined });
  await act(async () => { element.setAttribute("locale", "zh-CN"); element.config = { theme: "light" }; });
  expect(received.at(-1)).toMatchObject({ locale: "zh-CN", theme: "light" });
});

it("leaves an omitted theme uncontrolled while retaining the producer locale", () => {
  expect(resolveConfig({}, { endpoint: "/host-agent", locale: null, theme: null, "thread-id": null })).toMatchObject({ endpoint: "/host-agent", locale: "zh-CN", theme: undefined });
});

it.each(["", "   "])("rejects an explicitly empty endpoint: %s", endpoint => {
  expect(() => resolveConfig({ endpoint }, {})).toThrow("Invalid Agent UI endpoint.");
});

it("allows the producer to supply fetch without requiring or inventing an endpoint", async () => {
  const element = document.createElement("agent-ui");
  const listener = vi.fn();
  element.addEventListener("agent-error", listener);
  const before = calls.mounted;
  await act(async () => { document.body.append(element); });
  expect(listener).not.toHaveBeenCalled();
  expect(calls.configs.at(-1)?.endpoint).toBeUndefined();
  expect(calls.mounted).toBe(before + 1);
  await act(async () => { element.config = { endpoint: "/configured-agent" }; });
  expect(calls.configs.at(-1)?.endpoint).toBe("/configured-agent");
  expect(calls.mounted).toBe(before + 1);
});

it("releases a controlled theme when both the property and attribute are removed", async () => {
  const element = await mount({ theme: "dark" });
  expect(calls.configs.at(-1)?.theme).toBe("dark");
  await act(async () => { element.setAttribute("theme", "light"); element.config = {}; });
  expect(calls.configs.at(-1)?.theme).toBe("light");
  await act(async () => { element.removeAttribute("theme"); });
  expect(calls.configs.at(-1)?.theme).toBeUndefined();
});
