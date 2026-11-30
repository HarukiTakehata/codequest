import { describe, expect, it } from "vitest";
import {
  COLLAPSED_RAIL, GRID_BOTH_COLLAPSED, GRID_DEFAULT, GRID_LEFT_COLLAPSED, GRID_RIGHT_COLLAPSED,
  GRID_TWO_COLUMN, GRID_TWO_COLUMN_BOTH, GRID_TWO_COLUMN_LEFT, NARROW_BREAKPOINT,
  ONE_COLUMN_BREAKPOINT, TWO_COLUMN_BREAKPOINT, isNarrow, workspaceClass,
} from "../../apps/editor/src/model/layout";

describe("editor layout contract", () => {
  it("uses 960px as the narrow threshold and 1180/760 as responsive breakpoints", () => {
    expect(NARROW_BREAKPOINT).toBe(960);
    expect(TWO_COLUMN_BREAKPOINT).toBe(1180);
    expect(ONE_COLUMN_BREAKPOINT).toBe(760);
    expect(isNarrow(959)).toBe(true);
    expect(isNarrow(960)).toBe(false);
    expect(isNarrow(1180)).toBe(false);
  });

  it("exposes a 44px collapsed rail and deterministic grid templates", () => {
    expect(COLLAPSED_RAIL).toBe(44);
    expect(GRID_DEFAULT).toBe("minmax(180px, 1fr) minmax(0, 3fr) minmax(180px, 1fr)");
    expect(GRID_LEFT_COLLAPSED).toBe("44px minmax(0, 3fr) minmax(180px, 1fr)");
    expect(GRID_RIGHT_COLLAPSED).toBe("minmax(180px, 1fr) minmax(0, 3fr) 44px");
    expect(GRID_BOTH_COLLAPSED).toBe("44px minmax(0, 3fr) 44px");
    expect(GRID_TWO_COLUMN).toBe("280px minmax(0, 1fr)");
    expect(GRID_TWO_COLUMN_LEFT).toBe("44px minmax(0, 1fr)");
    expect(GRID_TWO_COLUMN_BOTH).toBe("44px minmax(0, 1fr)");
  });

  it("applies collapse modifier classes to the workspace grid", () => {
    expect(workspaceClass(false, false)).toBe("workspace-grid");
    expect(workspaceClass(true, false)).toBe("workspace-grid is-left-collapsed");
    expect(workspaceClass(false, true)).toBe("workspace-grid is-right-collapsed");
    expect(workspaceClass(true, true)).toBe("workspace-grid is-left-collapsed is-right-collapsed");
  });
});
