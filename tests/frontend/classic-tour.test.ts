import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassicDialogue } from "../../apps/web/src/api";
import { getClassicGuideStep, getClassicTourSteps } from "../../apps/web/src/tour";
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
    { id: "n3", type: "end" },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("classic editable driver.js guide", () => {
  it("builds ordered tour steps from dialogue guide nodes", () => {
    vi.stubGlobal("document", { querySelector: (selector: string) => selector.includes("classic-") ? {} : null });
    const t = (key: string) => key === "classic.dialogue" ? "对话" : key;
    expect(getClassicTourSteps(dialogue, t)).toEqual([
      { element: '[data-tour="classic-levels"]', title: "选择关卡", description: "先选择关卡" },
      { element: '[data-tour="classic-judge"]', title: "对话", description: "然后开始挑战" },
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
      element: '[data-tour="classic-judge"]', title: "对话", description: "然后开始挑战",
    });
    expect(getClassicGuideStep(dialogue.nodes[2], t)).toBeNull();
  });

  it("replaces the dialogue frame with the guide at the guided line", () => {
    const wrapper = fs.readFileSync(new URL("../../apps/web/src/components/ClassicDialoguePlayer.tsx", import.meta.url), "utf8");
    expect(wrapper).toContain("getClassicGuideStep(node, t)");
    expect(wrapper).toContain("createTour(\"classic\", t, [guide.step]");
    expect(wrapper).toContain("onNodeChange={handleNodeChange}");
    expect(wrapper).toContain("hideFrame={Boolean(guide)}");
    expect(wrapper).toContain("paused={Boolean(guide)}");
    expect(wrapper).toContain("controls.skip()");

    const shared = fs.readFileSync(new URL("../../packages/classic-dialogue-ui/src/ClassicDialoguePlayer.tsx", import.meta.url), "utf8");
    expect(shared).toContain('data-tour="classic-dialogue"');
    expect(shared).toContain("if (hideFrame) return <>{placeholder}</>;");
    expect(shared).toContain("onNodeChange?.(node)");
  });
});
