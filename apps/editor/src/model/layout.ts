/** Shared editor layout contract; CSS and tests both assert these values. */
export const NARROW_BREAKPOINT = 960;
export const TWO_COLUMN_BREAKPOINT = 1180;
export const ONE_COLUMN_BREAKPOINT = 760;
export const COLLAPSED_RAIL = 44;

export const GRID_DEFAULT = "minmax(180px, 1fr) minmax(0, 3fr) minmax(180px, 1fr)";
export const GRID_LEFT_COLLAPSED = `${COLLAPSED_RAIL}px minmax(0, 3fr) minmax(180px, 1fr)`;
export const GRID_RIGHT_COLLAPSED = `minmax(180px, 1fr) minmax(0, 3fr) ${COLLAPSED_RAIL}px`;
export const GRID_BOTH_COLLAPSED = `${COLLAPSED_RAIL}px minmax(0, 3fr) ${COLLAPSED_RAIL}px`;
export const GRID_TWO_COLUMN = "280px minmax(0, 1fr)";
export const GRID_TWO_COLUMN_NARROW = "240px minmax(0, 1fr)";
export const GRID_TWO_COLUMN_LEFT = `${COLLAPSED_RAIL}px minmax(0, 1fr)`;
export const GRID_TWO_COLUMN_RIGHT = "280px minmax(0, 1fr)";
export const GRID_TWO_COLUMN_BOTH = `${COLLAPSED_RAIL}px minmax(0, 1fr)`;

export function isNarrow(width: number): boolean {
  return width < NARROW_BREAKPOINT;
}

export function workspaceClass(leftCollapsed: boolean, rightCollapsed: boolean): string {
  return `workspace-grid${leftCollapsed ? " is-left-collapsed" : ""}${rightCollapsed ? " is-right-collapsed" : ""}`;
}
