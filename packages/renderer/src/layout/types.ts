export type LayoutTrackSize = number | string;
export type PanelDimension = number | string;

/** A row-owned presentation policy; the authoring layout still owns its tracks. */
export interface RowDrawerPolicy {
  /** drawer follows child order on either side; trailing-drawer retains its legacy ordering. */
  type: "drawer" | "trailing-drawer";
  primaryIndex: number;
  drawerIndex: number;
  minPrimaryWidth: number;
}

export interface RowNode {
  type: "row";
  id: string;
  children: LayoutNode[];
  gap?: number | undefined;
  sizes?: LayoutTrackSize[] | undefined;
  responsive?: RowDrawerPolicy | undefined;
}

export interface ColumnNode {
  type: "column";
  id: string;
  children: LayoutNode[];
  gap?: number | undefined;
  sizes?: LayoutTrackSize[] | undefined;
}

export interface StackNode {
  type: "stack";
  id: string;
  children: LayoutNode[];
  active?: string | undefined;
  /** Stable branch identities, in child order; external selection addresses this node's id. */
  viewIds?: string[] | undefined;
  keepMounted?: boolean | undefined;
}

export interface PanelNode {
  type: "panel";
  id: string;
  child: LayoutNode;
  width?: PanelDimension | undefined;
  height?: PanelDimension | undefined;
  minWidth?: number | undefined;
  maxWidth?: number | undefined;
  resizable?: boolean | undefined;
  /** Enables a manual toggle between width and this compact width. */
  collapsedWidth?: number | undefined;
}

/** A physical Layout outlet interpreted by the host's Slot runtime. */
export interface SlotNode {
  type: "slot";
  id: string;
  slotId: string;
}

export interface SidebarNode {
  type: "sidebar";
  id: string;
  defaultActive: string | null;
  header?: SlotNode | undefined;
  footer?: SlotNode | undefined;
  items: { id: string; child: SlotNode }[];
  content: LayoutNode;
}

export type LayoutNode =
  | SidebarNode
  | RowNode
  | ColumnNode
  | StackNode
  | PanelNode
  | SlotNode;
