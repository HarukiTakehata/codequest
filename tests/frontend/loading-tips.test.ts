import { describe, expect, it } from "vitest";
import { LOADING_TIPS, loadingTipText, pickLoadingTip, validateLoadingTips } from "../../apps/web/src/loading-tips";

describe("加载 Tip 词条", () => {
  it("词条数据完整且格式一致", () => {
    expect(validateLoadingTips()).toEqual([]);
    expect(LOADING_TIPS.length).toBe(42);
    expect(new Set(LOADING_TIPS.map((tip) => tip.id)).size).toBe(LOADING_TIPS.length);
  });

  it("从全量列表随机抽取，固定随机源可复现", () => {
    const first = pickLoadingTip({ locale: "zh", random: () => 0 });
    expect(first.id).toBe(LOADING_TIPS[0].id);
    expect(first.text).toBe(LOADING_TIPS[0].zh);

    const last = pickLoadingTip({ locale: "en", random: () => 0.999999 });
    expect(last.id).toBe(LOADING_TIPS[LOADING_TIPS.length - 1].id);
    expect(last.text).toBe(LOADING_TIPS[LOADING_TIPS.length - 1].en);
  });

  it("避免连续两次相同词条", () => {
    const first = pickLoadingTip({ locale: "zh", random: () => 0 });
    const second = pickLoadingTip({ locale: "zh", random: () => 0, avoidTipId: first.id });
    expect(second.id).not.toBe(first.id);
    expect(second.text).toBe(LOADING_TIPS[1].zh);
  });

  it("语言切换复用同一条词条正文", () => {
    const id = LOADING_TIPS[3].id;
    expect(loadingTipText(id, "zh")).toBe(LOADING_TIPS[3].zh);
    expect(loadingTipText(id, "en")).toBe(LOADING_TIPS[3].en);
    expect(loadingTipText("missing-tip", "zh")).toBe("");
  });

  it("非法随机值不会越界", () => {
    expect(pickLoadingTip({ locale: "zh", random: () => Number.NaN }).id).toBe(LOADING_TIPS[0].id);
    expect(pickLoadingTip({ locale: "zh", random: () => 1 }).id).toBe(LOADING_TIPS[LOADING_TIPS.length - 1].id);
  });
});
