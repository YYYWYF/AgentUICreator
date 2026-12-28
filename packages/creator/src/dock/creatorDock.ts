import type { CreatorDockMessages } from "./messages.js";
export { creatorDockMessages } from "./messages.js";

export const CREATOR_DOCK_ID = "agent-ui-creator-dock";

/** Read the parent page before loading the Dock's own React renderer. */
function hostReactVersion(): string | undefined {
  const host = window as Window & {
    React?: { version?: unknown };
    ReactDOM?: { version?: unknown };
    __REACT_DEVTOOLS_GLOBAL_HOOK__?: {
      renderers?: ReadonlyMap<number, { rendererPackageName?: unknown; version?: unknown }>;
      getFiberRoots?: (id: number) => ReadonlySet<unknown>;
    };
  };
  try {
    const versions = new Set<string>();
    const add = (value: unknown) => {
      if (typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value)) versions.add(value);
    };
    add(host.React?.version);
    add(host.ReactDOM?.version);
    const hook = host.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    hook?.renderers?.forEach((renderer, id) => {
      if (renderer.rendererPackageName === "react-dom" && hook.getFiberRoots?.(id).size !== 0) add(renderer.version);
    });
    return versions.size === 1 ? [...versions][0] : undefined;
  } catch { return undefined; }
}

/** Development-only entry. The iframe owns the UI; Shadow DOM isolates the tab. */
export function installCreatorDock({ creatorUrl, workspaceId, messages, initiallyOpen = false }: {
  creatorUrl: string; workspaceId?: string | undefined; messages: CreatorDockMessages; initiallyOpen?: boolean;
}): () => void {
  const dockId = CREATOR_DOCK_ID;
  if (new URLSearchParams(location.search).has("creator-preview") || document.getElementById(dockId)) return () => {};
  const frameUrl = new URL("/dock.html", creatorUrl);
  if (!["http:", "https:"].includes(frameUrl.protocol)) throw new Error("CREATOR_DOCK_URL_INVALID");
  if (workspaceId) frameUrl.searchParams.set("workspace", workspaceId);
  const host = document.createElement("div");
  host.id = dockId;
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; position: fixed; right: 1rem; top: 0; z-index: 2147483000; font-family: system-ui, sans-serif; }
    button { display: flex; align-items: center; gap: 0.6rem; padding: 0.55rem 0.85rem; border: 1px solid #d9e1ee; border-top: 0; border-radius: 0 0 0.8rem 0.8rem; color: #344054; background: #fff; box-shadow: 0 0.35rem 1rem rgb(16 24 40 / 12%); font: inherit; font-size: 0.82rem; font-weight: 650; cursor: grab; touch-action: pan-y; user-select: none; }
    button::before { content: '✦'; color: #175cd3; font-size: 1rem; }
    button::after { content: ''; display: block; flex: 0 0 auto; width: 0.45rem; height: 0.45rem; box-sizing: border-box; border-right: 2px solid #667085; border-bottom: 2px solid #667085; transform: translateY(-0.1rem) rotate(45deg); }
    button[aria-expanded='true']::after { transform: translateY(0.1rem) rotate(225deg); }
    button[data-dragging] { cursor: grabbing; }
    button:hover { background: #f8faff; }
    button:focus-visible { outline: 3px solid #84caff; outline-offset: 3px; }
    iframe { position: absolute; right: 0; top: 3rem; width: min(27rem, calc(100vw - 1.5rem)); height: min(43rem, calc(100vh - 4rem)); height: min(43rem, calc(100dvh - 4rem)); border: 1px solid #d0d5dd; border-radius: 0.9rem; background: #fff; box-shadow: 0 1rem 3rem rgb(16 24 40 / 22%); }
    iframe[hidden] { display: none; }
  `;

  const frame = document.createElement("iframe");
  frame.id = "agent-ui-creator-frame";
  frame.title = messages.label;
  frame.allow = "clipboard-write";
  frame.hidden = true;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.textContent = messages.label;
  toggle.setAttribute("aria-controls", frame.id);
  toggle.setAttribute("aria-expanded", "false");
  const positionKey = `${dockId}:left`;
  const openKey = `${dockId}:open:${frameUrl.href}`;
  let left: number | null = null;
  let suppressClick = false;
  let drag: { pointerId: number; startX: number; startLeft: number; moved: boolean } | null = null;

  const positionDock = (nextLeft: number) => {
    const toggleWidth = toggle.getBoundingClientRect().width;
    left = Math.max(0, Math.min(nextLeft, Math.max(0, window.innerWidth - toggleWidth)));
    host.style.left = `${left}px`;
    host.style.right = "auto";
    if (!frame.hidden) {
      // Keep the panel in the viewport even when the entry sits near either edge.
      const panelWidth = frame.getBoundingClientRect().width;
      const panelLeft = Math.max(8, Math.min(left + toggleWidth - panelWidth,
        window.innerWidth - panelWidth - 8));
      frame.style.left = `${panelLeft - left}px`;
      frame.style.right = "auto";
    }
  };

  toggle.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    drag = { pointerId: event.pointerId, startX: event.clientX,
      startLeft: host.getBoundingClientRect().left, moved: false };
    toggle.setPointerCapture(event.pointerId);
  });
  toggle.addEventListener("pointermove", (event) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const delta = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(delta) < 5) return;
    drag.moved = true;
    suppressClick = true;
    toggle.setAttribute("data-dragging", "");
    positionDock(drag.startLeft + delta);
  });
  const finishDrag = (event: PointerEvent) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const moved = drag.moved;
    drag = null;
    toggle.removeAttribute("data-dragging");
    if (toggle.hasPointerCapture(event.pointerId)) toggle.releasePointerCapture(event.pointerId);
    if (moved && left !== null) {
      try { localStorage.setItem(positionKey, String(left)); } catch { /* Storage may be unavailable. */ }
    }
  };
  toggle.addEventListener("pointerup", finishDrag);
  toggle.addEventListener("pointercancel", finishDrag);
  toggle.addEventListener("lostpointercapture", finishDrag);
  const resize = () => positionDock(left ?? host.getBoundingClientRect().left);
  window.addEventListener("resize", resize);

  toggle.addEventListener("click", (event) => {
    if (suppressClick && event.detail !== 0) {
      suppressClick = false;
      return;
    }
    const opening = frame.hidden;
    if (opening && frame.getAttribute("src") === null) {
      const version = workspaceId && hostReactVersion();
      if (version) frameUrl.searchParams.set("reactVersion", version);
      host.setAttribute("data-connecting", "");
      window.dispatchEvent(new Event("agent-ui:preview-connecting"));
      frame.src = frameUrl.href;
    } else if (!opening && host.hasAttribute("data-connecting") && !(window as Window & { __agentUIPreviewEnvironmentReady?: boolean }).__agentUIPreviewEnvironmentReady) {
      host.removeAttribute("data-connecting");
      frame.removeAttribute("src");
      window.dispatchEvent(new Event("agent-ui:preview-connecting"));
    }
    frame.hidden = !opening;
    try { sessionStorage.setItem(openKey, String(opening)); } catch { /* Keep the panel usable without browser storage. */ }
    toggle.setAttribute("aria-expanded", String(opening));
    toggle.textContent = opening ? messages.collapse : messages.label;
    positionDock(left ?? host.getBoundingClientRect().left);
  });

  shadow.append(style, frame, toggle);
  document.body.append(host);
  try {
    const saved = localStorage.getItem(positionKey);
    if (saved !== null && Number.isFinite(Number(saved))) positionDock(Number(saved));
  } catch { /* Keep the default position when storage is unavailable. */ }
  let restoreOpen = initiallyOpen;
  try { restoreOpen ||= sessionStorage.getItem(openKey) === "true"; } catch { /* Keep the configured initial state. */ }
  if (restoreOpen) toggle.click();
  else window.dispatchEvent(new Event("agent-ui:preview-connecting"));
  return () => {
    window.removeEventListener("resize", resize);
    host.remove();
  };
}
