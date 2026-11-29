import { describe, expect, it } from "vitest";
import { scrollTargetFor, tabFromScroll, TAB_ANCHOR_GUTTER, TAB_SYNC_MARGIN } from "../../apps/editor/src/App";
import { createInitialState, workspaceReducer } from "../../apps/editor/src/state/workspace";

describe("editor left panel tab scrolling", () => {
  const offsets = { scene: 0, assets: 420 };

  it("anchors assets 8px below the scroll container top and scene at zero", () => {
    expect(TAB_ANCHOR_GUTTER).toBe(8);
    expect(scrollTargetFor("assets", offsets)).toBe(412);
    expect(scrollTargetFor("scene", offsets)).toBe(0);
    expect(scrollTargetFor("scene", { scene: 6, assets: 420 })).toBe(6);
  });

  it("clamps negative offsets instead of scrolling the page", () => {
    expect(scrollTargetFor("assets", { scene: 0, assets: 4 })).toBe(0);
    expect(scrollTargetFor("scene", { scene: -10, assets: 4 })).toBe(0);
  });

  it("syncs the tab from scroll position with a 24px margin", () => {
    expect(TAB_SYNC_MARGIN).toBe(24);
    expect(tabFromScroll(0, 420)).toBe("scene");
    expect(tabFromScroll(395, 420)).toBe("scene");
    expect(tabFromScroll(396, 420)).toBe("assets");
    expect(tabFromScroll(600, 420)).toBe("assets");
    expect(tabFromScroll(0, 0)).toBe("assets");
  });

  it("click target stays inside the matching sync band (no observer flip-back)", () => {
    const assetsScroll = scrollTargetFor("assets", offsets);
    expect(tabFromScroll(assetsScroll, offsets.assets)).toBe("assets");
    const sceneScroll = scrollTargetFor("scene", offsets);
    expect(tabFromScroll(sceneScroll, offsets.assets)).toBe("scene");
  });

  it("keeps leftTab in ui state across load/restore", () => {
    const initial = createInitialState();
    const selected = workspaceReducer(initial, { type: "ui", patch: { leftTab: "assets" } });
    expect(selected.ui.leftTab).toBe("assets");
    const restored = workspaceReducer(initial, { type: "load", document: selected.document, ui: { leftTab: "assets" }, restored: true, fallback: false });
    expect(restored.ui.leftTab).toBe("assets");
  });
});
