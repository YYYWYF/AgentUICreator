// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LayoutRenderer, type PanelNode, type RowNode } from "../src/index.js";

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

it.each([0, 1])("manually collapses a Panel on side %s without replacing its children or model", async index => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const panel: PanelNode = { type: "panel", id: "navigation", width: 280, collapsedWidth: 48,
    child: { type: "slot", id: "history", slotId: "history" } };
  const content = { type: "slot" as const, id: "chat", slotId: "chat" };
  const node: RowNode = { type: "row", id: "root",
    sizes: index === 0 ? ["max-content", "minmax(0, 1fr)"] : ["minmax(0, 1fr)", "max-content"],
    children: index === 0 ? [panel, content] : [content, panel] };
  const before = JSON.stringify(node);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LayoutRenderer root={node}
      drawerLabels={{ open: "Open", close: "Close", collapse: "Collapse", restore: "Restore" }}
      renderSlot={slot => slot.slotId === "history" ? <input defaultValue="search" /> : <p>chat</p>} />));
    const frame = host.querySelector<HTMLElement>('[data-layout-type="panel"]')!;
    const input = frame.querySelector("input")!;
    const toggle = frame.querySelector("button")!;
    input.value = "retained search";
    expect(frame.style.width).toBe("280px");
    expect(host.querySelector("dialog, [data-layout-responsive]")).toBeNull();
    await act(async () => toggle.click());
    expect(frame.style.width).toBe("48px");
    expect(frame.dataset.layoutPanelState).toBe("compact");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(frame.querySelector("input")).toBe(input);
    expect(input.value).toBe("retained search");
    await act(async () => toggle.click());
    expect(frame.style.width).toBe("280px");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(input.value).toBe("retained search");
    expect(JSON.stringify(node)).toBe(before);
  } finally { await act(async () => root.unmount()); }
});
