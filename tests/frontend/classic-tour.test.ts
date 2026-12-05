import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassicDialogue } from "../../apps/web/src/api";
import { CLASSIC_GUIDE_TARGETS } from "../../src/lib/classic/format";
import { getClassicGuideStep, getClassicTourSteps, nextClassicGuideState, type ActiveGuideState } from "../../apps/web/src/tour";
import { builtin } from "../helpers/sqlite-d1";

const fs = builtin<{ readFileSync(path: URL, encoding: string): string }>("node:fs");

const dialogue: ClassicDialogue = {
  id: "d1",
  title: "引导",
  startNodeId: "n1",
  typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 0 },
  nodes: [
    { id: "n1", type: "line", text: "先选择关卡", guide: { target: "levels", title: "选择关卡" }, next: "n2" },
    { id: "n2", type: "line", text: "然后开始挑战", guide: { target: "judge" }, next: "n3" },
    { id: "n3", type: "line", text: "先阅读题目", guide: { target: "problem" }, next: "n4" },
    { id: "n4", type: "end" },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("classic editable driver.js guide", () => {
  it("builds ordered tour steps from dialogue guide nodes", () => {
    vi.stubGlobal("document", { querySelector: (selector: string) => selector.includes("classic-") ? {} : null });
    const t = (key: string) => key === "classic.dialogue" ? "对话" : key;
    expect(getClassicTourSteps(dialogue, t)).toEqual([
      { nodeId: "n1", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" },
      { nodeId: "n2", element: '[data-tour="classic-judge"]', title: "对话", description: "然后开始挑战" },
      { nodeId: "n3", element: '[data-tour="classic-problem"]', title: "对话", description: "先阅读题目" },
    ]);
  });

  it("does not create hard-coded tour steps without guide metadata", () => {
    vi.stubGlobal("document", { querySelector: () => ({}) });
    const plain = { ...dialogue, nodes: dialogue.nodes.map((node) => ({ ...node, guide: undefined })) };
    expect(getClassicTourSteps(plain, (key) => key)).toEqual([]);
  });

  it("resolves a single guide step only when its target exists", () => {
    vi.stubGlobal("document", { querySelector: (selector: string) => selector.includes("classic-judge") ? {} : null });
    const t = (key: string) => key === "classic.dialogue" ? "对话" : key;
    expect(getClassicGuideStep(dialogue.nodes[0], t)).toBeNull();
    expect(getClassicGuideStep(dialogue.nodes[1], t)).toEqual({
      nodeId: "n2", element: '[data-tour="classic-judge"]', title: "对话", description: "然后开始挑战",
    });
    expect(getClassicGuideStep(dialogue.nodes[2], t)).toBeNull();
    expect(getClassicGuideStep(dialogue.nodes[3], t)).toBeNull();
  });

  it("maps every granular guide target to its learner DOM anchor", () => {
    vi.stubGlobal("document", { querySelector: () => ({}) });
    const expected: Record<(typeof CLASSIC_GUIDE_TARGETS)[number], string> = {
      levels: '[data-tour="classic-levels"]',
      level: '[data-tour="classic-level-card"]',
      overview: '[data-tour="classic-level-head"]',
      document: '[data-tour="classic-document"]',
      problem: '[data-tour="classic-problem"]',
      editor: '[data-tour="classic-editor"]',
      actions: '[data-tour="classic-actions"]',
      goals: '[data-tour="classic-goals"]',
      testcases: '[data-tour="classic-testcases"]',
      judge: '[data-tour="classic-judge"]',
      result: '[data-tour="classic-judge-result"]',
    };
    const t = (key: string) => key;
    for (const target of CLASSIC_GUIDE_TARGETS) {
      expect(getClassicGuideStep({ id: "n1", type: "line", text: "说明", next: "n2", guide: { target } }, t), target)
        .toEqual({ nodeId: "n1", element: expected[target], title: "classic.dialogue", description: "说明" });
    }
  });

  it("clears an active guide once playback advances to a node without guide metadata", () => {
    const handled = new Set<string>();
    const step = { nodeId: "n2", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" };
    const current: ActiveGuideState = { nodeId: "n2", step, key: "n2-key", chain: [step], index: 0, finishing: "next" };
    expect(nextClassicGuideState(current, "n3", null, null, handled)).toBeNull();
    expect(handled.size).toBe(0);
  });

  it("keeps an active guide on its own node and resolves its chain position", () => {
    const handled = new Set<string>();
    const step = { nodeId: "n2", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" };
    const nextStep = { nodeId: "n3", element: '[data-tour="classic-problem"]', title: "题目", description: "先阅读题目" };
    const chain = [step, nextStep];
    const current: ActiveGuideState = { nodeId: "n2", step, key: "n2-key", chain, index: 0, finishing: false };
    expect(nextClassicGuideState(current, "n2", step, "n2-key", handled, chain)).toBe(current);
    const next = nextClassicGuideState(current, "n3", nextStep, "n3-key", handled, chain);
    expect(next).toEqual({ nodeId: "n3", step: nextStep, key: "n3-key", chain, index: 1, finishing: false });
    expect(nextClassicGuideState(next, "n4", null, null, handled, chain)).toBeNull();
    // The resolver must stay pure because React may invoke the state updater twice in StrictMode.
    expect(handled.size).toBe(0);
  });

  it("refreshes the active chain when a guide node is added while the popover is open", () => {
    const handled = new Set<string>();
    const step = { nodeId: "n2", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" };
    const nextStep = { nodeId: "n3", element: '[data-tour="classic-problem"]', title: "题目", description: "先阅读题目" };
    const current: ActiveGuideState = { nodeId: "n2", step, key: "n2-key", chain: [step], index: 0, finishing: false };
    expect(nextClassicGuideState(current, "n2", step, "n2-key", handled, [step, nextStep])).toEqual({
      nodeId: "n2", step, key: "n2-key", chain: [step, nextStep], index: 0, finishing: false,
    });
  });

  it("falls back to the active step if the computed chain omitted it", () => {
    const handled = new Set<string>();
    const step = { nodeId: "n2", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" };
    const other = { nodeId: "n3", element: '[data-tour="classic-problem"]', title: "题目", description: "先阅读题目" };
    expect(nextClassicGuideState(null, "n2", step, "n2-key", handled, [other])).toEqual({
      nodeId: "n2", step, key: "n2-key", chain: [step], index: 0, finishing: false,
    });
    expect(handled.size).toBe(0);
  });

  it("does not replay a guide that was already handled", () => {
    const handled = new Set<string>(["n2-key"]);
    const step = { nodeId: "n2", element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" };
    expect(nextClassicGuideState(null, "n2", step, "n2-key", handled, [step])).toBeNull();
  });

  it("replaces the dialogue frame with the guide at the guided line", () => {
    const wrapper = fs.readFileSync(new URL("../../apps/web/src/components/ClassicDialoguePlayer.tsx", import.meta.url), "utf8");
    expect(wrapper).toContain("getClassicGuideStep(node, t)");
    expect(wrapper).toContain("nextClassicGuideState(current, playbackNode?.id, step, key, handledGuides.current, chain)");
    expect(wrapper).toContain("handledGuides.current.add(guide.key)");
    expect(wrapper).toContain("createTour(\"classic\", t, guide.chain");
    expect(wrapper).toContain("tour.drive(guide.index)");
    expect(wrapper).toContain("closeOnNext: true");
    expect(wrapper).toContain("showButtons: [\"next\", \"close\"]");
    expect(wrapper).toContain("onNodeChange={handleNodeChange}");
    expect(wrapper).toContain("hideFrame={Boolean(guide)}");
    expect(wrapper).toContain("paused={Boolean(guide)}");
    expect(wrapper).toContain("controls.skip()");

    const shared = fs.readFileSync(new URL("../../packages/classic-dialogue-ui/src/ClassicDialoguePlayer.tsx", import.meta.url), "utf8");
    expect(shared).toContain("if (hideFrame) return <>{placeholder}</>;");
    expect(shared).toContain("onNodeChange?.(node)");
  });
});
