import { describe, expect, it } from "vitest";
import {
  advanceEntry,
  BAR_COMPLETE_MS,
  CONTENT_IN_MS,
  ENTER_SETTLE_MS,
  entryPercent,
  HARD_TIMEOUT_MS,
  markEntryReady,
  startEntry,
  TIP_MIN_VISIBLE_MS,
  TIP_OUT_MS,
  TIP_ROTATE_MS,
} from "../../apps/web/src/entry-transition";

function step(at: number, state: ReturnType<typeof startEntry>) {
  return advanceEntry(state, at);
}

describe("进入过渡时间轴", () => {
  it("内容立刻就绪时仍满足 tip 最短 1s", () => {
    let state = startEntry("free", 0, true);
    state = step(TIP_MIN_VISIBLE_MS - 1, state);
    expect(state.phase).toBe("holding");
    expect(state.completingAt).toBeNull();

    state = step(TIP_MIN_VISIBLE_MS, state);
    expect(state.phase).toBe("completing");
    expect(state.completingAt).toBe(TIP_MIN_VISIBLE_MS);
  });

  it("从 entering 进入 holding 的时间是入场动画完成时", () => {
    let state = startEntry("free", 0, true);
    state = step(ENTER_SETTLE_MS - 1, state);
    expect(state.phase).toBe("entering");
    state = step(ENTER_SETTLE_MS, state);
    expect(state.phase).toBe("holding");
  });

  it("内容晚到时就绪即收尾，不再等 1s", () => {
    let state = startEntry("course:c1", 0, false);
    state = step(2400, state);
    expect(state.phase).toBe("holding");
    expect(state.completingAt).toBeNull();

    state = markEntryReady(state, 2400);
    state = step(2400, state);
    expect(state.phase).toBe("completing");
    expect(state.completingAt).toBe(2400);
  });

  it("未就绪时每 5s 原地换词，且不改变相位", () => {
    let state = startEntry("free", 0, false);
    state = step(TIP_ROTATE_MS - 1, state);
    expect(state.rotations).toBe(0);

    state = step(TIP_ROTATE_MS, state);
    expect(state.phase).toBe("holding");
    expect(state.rotations).toBe(1);
    expect(state.tipMountedAt).toBe(TIP_ROTATE_MS);

    state = step(TIP_ROTATE_MS * 2, state);
    expect(state.rotations).toBe(2);
  });

  it("换词后就绪要等新词条显示满 1s", () => {
    let state = startEntry("free", 0, false);
    state = step(TIP_ROTATE_MS, state);
    state = markEntryReady(state, 5600);
    state = step(5600, state);
    expect(state.phase).toBe("holding");

    state = step(5999, state);
    expect(state.phase).toBe("holding");

    state = step(6000, state);
    expect(state.phase).toBe("completing");
    expect(state.completingAt).toBe(6000);
  });

  it("退场各阶段按常量依次推进", () => {
    let state = startEntry("free", 0, true);
    state = step(TIP_MIN_VISIBLE_MS, state);
    expect(state.phase).toBe("completing");

    state = step(TIP_MIN_VISIBLE_MS + BAR_COMPLETE_MS, state);
    expect(state.phase).toBe("leaving");
    expect(state.leavingAt).toBe(TIP_MIN_VISIBLE_MS + BAR_COMPLETE_MS);

    state = step(TIP_MIN_VISIBLE_MS + BAR_COMPLETE_MS + TIP_OUT_MS, state);
    expect(state.phase).toBe("revealing");

    state = step(TIP_MIN_VISIBLE_MS + BAR_COMPLETE_MS + TIP_OUT_MS + CONTENT_IN_MS, state);
    expect(state.phase).toBe("done");
  });

  it("30s 仍未就绪时强制收尾", () => {
    let state = startEntry("free", 0, false);
    for (let at = TIP_ROTATE_MS; at < HARD_TIMEOUT_MS; at += TIP_ROTATE_MS) {
      state = step(at, state);
    }
    state = step(HARD_TIMEOUT_MS - 1, state);
    expect(state.phase).toBe("holding");
    expect(state.readyAt).toBeNull();

    state = step(HARD_TIMEOUT_MS, state);
    expect(state.readyAt).toBe(HARD_TIMEOUT_MS);
    expect(state.phase).toBe("completing");
  });

  it("进度条单调递增，就绪前后分别停在 92% 与 100%", () => {
    let state = startEntry("free", 0, false);
    state = step(1200, state);
    const mid = entryPercent(state);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThanOrEqual(92);

    state = step(4000, state);
    expect(entryPercent(state)).toBe(92);

    state = markEntryReady(state, 4000);
    state = step(4000, state);
    expect(entryPercent(state)).toBe(92);

    state = step(4000 + BAR_COMPLETE_MS, state);
    expect(entryPercent(state)).toBe(100);
  });

  it("真实进度只增不减且未就绪不超过 98%", () => {
    let state = startEntry("free", 0, false);
    state = step(1000, state);
    const withReal = entryPercent(state, 0.995);
    expect(withReal).toBeLessThanOrEqual(98);
    expect(withReal).toBeGreaterThanOrEqual(entryPercent(state, 0.1));
  });
});
