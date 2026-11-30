import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClassicDialogue } from "../../apps/web/src/api";
import { getClassicTourSteps } from "../../apps/web/src/tour";

const dialogue: ClassicDialogue = {
  id: "d1",
  title: "引导",
  startNodeId: "n1",
  speakers: [],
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
});
