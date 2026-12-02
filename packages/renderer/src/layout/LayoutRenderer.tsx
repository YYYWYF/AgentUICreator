import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { LayoutNode, LayoutTrackSize, PanelDimension, PanelNode, RowNode, SidebarNode, SlotNode } from "./types.js";
import { isGridTrackOnlyDimension } from "./panelDimension.js";

import "./layout.css";

export interface LayoutRendererProps {
  root: LayoutNode;
  theme?: string | undefined;
  renderSlot?: ((slot: SlotNode) => ReactNode) | undefined;
  renderSidebar?: ((node: SidebarNode, renderNode: (node: LayoutNode) => ReactNode) => ReactNode) | undefined;
  stackActiveViews?: Readonly<Record<string, string | null>> | undefined;
  className?: string | undefined;
  drawerLabels?: {
    open: string;
    close: string;
    collapse: string;
    restore: string;
  } | undefined;
}

interface LayoutNodeViewProps {
  node: LayoutNode;
  renderSlot?: ((slot: SlotNode) => ReactNode) | undefined;
  renderSidebar?: ((node: SidebarNode, renderNode: (node: LayoutNode) => ReactNode) => ReactNode) | undefined;
  drawerLabels?: LayoutRendererProps["drawerLabels"];
  stackActiveViews?: LayoutRendererProps["stackActiveViews"];
}

function toTrackSize(size: LayoutTrackSize): string {
  return typeof size === "number" ? `${size}fr` : size;
}

function toGridTemplate(
  sizes: LayoutTrackSize[] | undefined,
  childCount: number,
): string | undefined {
  if (sizes !== undefined) {
    return sizes.map(toTrackSize).join(" ");
  }

  return childCount > 0
    ? `repeat(${childCount}, minmax(0, 1fr))`
    : undefined;
}

function toPanelDimension(value: PanelDimension | undefined): PanelDimension | undefined {
  return value !== undefined && isGridTrackOnlyDimension(value) ? undefined : value;
}

function renderChildren(
  children: LayoutNode[],
  renderSlot: LayoutNodeViewProps["renderSlot"],
  drawerLabels: LayoutNodeViewProps["drawerLabels"],
  renderSidebar: LayoutNodeViewProps["renderSidebar"],
  stackActiveViews: LayoutNodeViewProps["stackActiveViews"],
): ReactNode {
  return children.map((child) => (
    <LayoutNodeView key={child.id} node={child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
  ));
}

function ResponsiveRow({ node, renderSlot, drawerLabels, renderSidebar, stackActiveViews }: LayoutNodeViewProps & { node: RowNode }) {
  if (drawerLabels === undefined) {
    throw new Error("Responsive Row requires project locale drawer labels.");
  }
  const policy = node.responsive!;
  const shellRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const occupiedRef = useRef(0);
  const [narrow, setNarrow] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const grid = gridRef.current;
    if (shell === null || grid === null) return;
    const measure = () => {
      const width = shell.clientWidth;
      // A hidden surface has no usable layout measurement. Keep its current
      // composition until it is visible instead of relaying out its children.
      if (width <= 0) return;
      const nodes = Array.from(grid.children) as HTMLElement[];
      const gap = node.gap ?? 0;
      const occupied = nodes.reduce((sum, child, index) => {
        if (index === policy.primaryIndex) return sum;
        if (index === policy.drawerIndex && (narrow || collapsed)) return sum;
        return sum + child.getBoundingClientRect().width;
      }, 0);
      if (!narrow && !collapsed) occupiedRef.current = occupied;
      const required = Math.max(occupied, occupiedRef.current) + policy.minPrimaryWidth + gap * (node.children.length - 1);
      setNarrow(width < required);
    };
    measure();
    // Switching the grid/drawer layout changes descendant sizes. Keep that
    // React commit outside the observer's current notification delivery.
    let frame: number | undefined;
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => { frame = undefined; measure(); });
    });
    observer.observe(shell);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [node, policy, narrow, collapsed]);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (drawer === null) return;
    if (narrow && drawerOpen && !drawer.open) drawer.showModal();
    if ((!narrow || !drawerOpen) && drawer.open) drawer.close();
  }, [narrow, drawerOpen]);

  const drawerVisibleInGrid = !narrow && !collapsed;
  const sizes = node.sizes?.filter((_, index) => drawerVisibleInGrid || index !== policy.drawerIndex);
  const labels = drawerLabels;
  const side = policy.drawerIndex < policy.primaryIndex ? "left" : "right";
  const toggleLabel = narrow ? labels.open : collapsed ? labels.restore : labels.collapse;
  return (
    <div className="app-ui-layout-responsive-row" ref={shellRef} data-layout-responsive={narrow ? "drawer" : "grid"}>
      <div className="app-ui-layout-drawer-controls" style={{ gridTemplateColumns: toGridTemplate(sizes, node.children.length - (drawerVisibleInGrid ? 0 : 1)) }}>
        <button data-agent-ui-owned="" type="button" aria-label={toggleLabel} title={toggleLabel}
          aria-expanded={narrow ? drawerOpen : !collapsed} aria-controls={drawerId}
          style={{ gridColumn: drawerVisibleInGrid ? policy.drawerIndex + 1 : side === "left" ? 1 : node.children.length - 1, justifySelf: drawerVisibleInGrid || side === "right" ? "end" : "start" }}
          onClick={() => narrow ? setDrawerOpen(true) : setCollapsed(!collapsed)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d={side === "left" ? "M9 3v18" : "M15 3v18"} /></svg>
        </button>
      </div>
      <div
        className="app-ui-layout-node app-ui-layout-row"
        data-layout-node-id={node.id}
        data-layout-type={node.type}
        data-layout-drawer-state={narrow ? drawerOpen ? "open" : "closed" : collapsed ? "collapsed" : "inline"}
        ref={gridRef}
        style={{ gap: node.gap, gridTemplateColumns: toGridTemplate(sizes, node.children.length - (drawerVisibleInGrid ? 0 : 1)) }}
      >
        {node.children.map((child, index) => index === policy.drawerIndex ? (
          <dialog
            key={child.id}
            id={drawerId}
            className="app-ui-layout-drawer"
            data-layout-drawer-side={side}
            data-layout-drawer-mode={narrow ? "modal" : collapsed ? "collapsed" : "inline"}
            ref={drawerRef}
            onClose={() => setDrawerOpen(false)}
          >
            <button data-agent-ui-owned="" className="app-ui-layout-drawer-close" type="button" onClick={() => setDrawerOpen(false)} aria-label={labels.close} title={labels.close}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
            <LayoutNodeView node={child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
          </dialog>
        ) : <LayoutNodeView key={child.id} node={child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />)}
      </div>
    </div>
  );
}

function CollapsiblePanel({ node, renderSlot, drawerLabels, renderSidebar, stackActiveViews }: LayoutNodeViewProps & { node: PanelNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  if (drawerLabels === undefined) throw new Error("Collapsible Panel requires project locale layout labels.");
  const label = collapsed ? drawerLabels.restore : drawerLabels.collapse;
  const resizable = !collapsed && node.resizable === true;
  return (
    <div className="app-ui-layout-node app-ui-layout-panel app-ui-layout-collapsible-panel"
      data-layout-node-id={node.id} data-layout-type="panel"
      data-layout-panel-state={collapsed ? "compact" : "expanded"} data-resizable={resizable}
      style={{ width: collapsed ? node.collapsedWidth : toPanelDimension(node.width),
        height: toPanelDimension(node.height), minWidth: collapsed ? node.collapsedWidth : node.minWidth,
        maxWidth: collapsed ? node.collapsedWidth : node.maxWidth,
        overflow: resizable ? "auto" : undefined, resize: resizable ? "horizontal" : undefined }}>
      <button data-agent-ui-owned="" className="app-ui-layout-panel-toggle" type="button"
        aria-label={label} title={label} aria-expanded={!collapsed} aria-controls={contentId}
        onClick={() => setCollapsed(value => !value)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /></svg>
      </button>
      <div id={contentId} className="app-ui-layout-panel-content">
        <LayoutNodeView node={node.child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
      </div>
    </div>
  );
}

function LayoutNodeView({ node, renderSlot, drawerLabels, renderSidebar, stackActiveViews }: LayoutNodeViewProps) {
  if (node.type === "sidebar") {
    if (!renderSidebar) throw new Error("Sidebar requires a Host renderSidebar adapter.");
    return <div className="app-ui-layout-node app-ui-layout-sidebar" data-layout-node-id={node.id} data-layout-type="sidebar">{renderSidebar(node, child => <LayoutNodeView key={child.id} node={child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />)}</div>;
  }
  if (node.type === "row") {
    if (node.responsive !== undefined && (
      node.responsive.primaryIndex >= node.children.length ||
      node.responsive.primaryIndex === node.responsive.drawerIndex ||
      (node.responsive.type === "trailing-drawer" && node.responsive.primaryIndex > node.responsive.drawerIndex) ||
      node.responsive.drawerIndex > node.children.length
    )) {
      throw new Error(`Invalid responsive Row indices for "${node.id}".`);
    }
    if (node.responsive !== undefined && node.responsive.drawerIndex < node.children.length) {
      return <ResponsiveRow node={node} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />;
    }
    const style: CSSProperties = {
      gap: node.gap,
      gridTemplateColumns: toGridTemplate(node.sizes, node.children.length),
    };

    return (
      <div
        className="app-ui-layout-node app-ui-layout-row"
        data-layout-node-id={node.id}
        data-layout-type={node.type}
        style={style}
      >
        {renderChildren(node.children, renderSlot, drawerLabels, renderSidebar, stackActiveViews)}
      </div>
    );
  }

  if (node.type === "column") {
    const style: CSSProperties = {
      gap: node.gap,
      gridTemplateRows: toGridTemplate(node.sizes, node.children.length),
    };

    return (
      <div
        className="app-ui-layout-node app-ui-layout-column"
        data-layout-node-id={node.id}
        data-layout-type={node.type}
        style={style}
      >
        {renderChildren(node.children, renderSlot, drawerLabels, renderSidebar, stackActiveViews)}
      </div>
    );
  }

  if (node.type === "stack") {
    const selected = node.viewIds ? stackActiveViews?.[node.id] : undefined;
    const selectedIndex = selected && node.viewIds ? node.viewIds.indexOf(selected) : -1;
    const activeChild = selectedIndex >= 0 ? node.children[selectedIndex] :
      node.children.find((child) => child.id === node.active) ?? node.children[0];
    const activeIndex = activeChild === undefined ? -1 : node.children.indexOf(activeChild);

    return (
      <div
        className="app-ui-layout-node app-ui-layout-stack"
        data-active-node-id={activeChild?.id}
        data-stack-navigation-id={node.viewIds ? node.id : undefined}
        data-active-view={node.viewIds?.[activeIndex]}
        data-layout-node-id={node.id}
        data-layout-type={node.type}
      >
        {node.keepMounted ? node.children.map((child, index) => (
          <div key={node.viewIds?.[index] ?? child.id} className="app-ui-layout-stack-view"
            data-stack-view={node.viewIds?.[index] ?? child.id} hidden={child !== activeChild} inert={child !== activeChild}>
            <LayoutNodeView node={child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
          </div>
        )) : activeChild === undefined ? null : (
          <LayoutNodeView node={activeChild} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
        )}
      </div>
    );
  }

  if (node.type === "panel") {
    if (node.collapsedWidth !== undefined) {
      return <CollapsiblePanel node={node} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />;
    }
    const style: CSSProperties = {
      width: toPanelDimension(node.width),
      height: toPanelDimension(node.height),
      minWidth: node.minWidth,
      maxWidth: node.maxWidth,
      overflow: node.resizable === true ? "auto" : undefined,
      resize: node.resizable === true ? "horizontal" : undefined,
    };

    return (
      <div
        className="app-ui-layout-node app-ui-layout-panel"
        data-layout-node-id={node.id}
        data-layout-type={node.type}
        data-resizable={node.resizable === true}
        style={style}
      >
        <LayoutNodeView node={node.child} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
      </div>
    );
  }

  return (
    <div
      className="app-ui-layout-node app-ui-layout-slot"
      data-layout-node-id={node.id}
      data-layout-type={node.type}
      data-slot-id={node.slotId}
    >
      {renderSlot === undefined ? (
        <div className="app-ui-layout-slot-placeholder">
          <span>Slot</span>
          <strong>{node.slotId}</strong>
        </div>
      ) : (
        renderSlot(node)
      )}
    </div>
  );
}

export function LayoutRenderer({
  root,
  theme,
  renderSlot,
  renderSidebar,
  className,
  drawerLabels,
  stackActiveViews,
}: LayoutRendererProps) {
  const rootClassName = ["app-ui-layout-root", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClassName}
      data-theme={theme}
    >
      <LayoutNodeView node={root} renderSlot={renderSlot} drawerLabels={drawerLabels} renderSidebar={renderSidebar} stackActiveViews={stackActiveViews} />
    </div>
  );
}
