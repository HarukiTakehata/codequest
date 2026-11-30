import { describe, expect, it } from "vitest";
import {
  applyPlaybackWrites,
  evaluatePlaybackCondition,
  resolvePlaybackTarget,
  visiblePlaybackOptions,
  type DialoguePlaybackDialogue,
} from "../../packages/classic-dialogue-ui/src/playback";
import { evaluateCondition } from "../../src/lib/classic/conditions";

const dialogue: DialoguePlaybackDialogue = {
  id: "d01",
  startNodeId: "set",
  speakers: [],
  typewriter: { enabled: true, charsPerSecond: 30, autoAdvanceMs: 0 },
  nodes: [
    { id: "set", type: "set", writes: [{ key: "score", op: "add", value: 2 }], next: "branch" },
    { id: "branch", type: "branch", cases: [{ condition: { kind: "var", key: "score", op: "gte", value: 2 }, next: "choice" }], elseNext: "line" },
    { id: "choice", type: "choice", prompt: "选择", options: [
      { id: "visible", text: "可见", next: "line" },
      { id: "hidden", text: "隐藏", conditions: [{ kind: "var", key: "ready", op: "eq", value: true }], next: "line" },
    ] },
    { id: "line", type: "line", text: "继续", next: "end" },
    { id: "end", type: "end" },
  ],
};

describe("classic dialogue playback", () => {
  it("matches the authoritative condition semantics", () => {
    const variables = { score: 2, ready: false };
    const completed = (id: string) => id === "l01";
    const conditions = [
      { kind: "var", key: "score", op: "gte", value: 2 },
      { kind: "var", key: "ready", op: "ne", value: true },
      { kind: "all", conditions: [{ kind: "var", key: "score", op: "gt", value: 1 }, { kind: "not", condition: { kind: "var", key: "ready", op: "eq", value: true } }] },
      { kind: "any", conditions: [{ kind: "levelPassed", levelId: "l01" }, { kind: "var", key: "score", op: "lt", value: 0 }] },
    ];
    for (const condition of conditions) {
      expect(evaluatePlaybackCondition(condition, variables, completed))
        .toBe(evaluateCondition(condition as never, variables, completed));
    }
  });

  it("applies set/branch before displaying a node and filters invisible options", () => {
    const target = resolvePlaybackTarget(dialogue, "set", { score: 0, ready: false }, [], () => false);
    expect(target).toMatchObject({ nodeId: "choice", done: false, variables: { score: 2, ready: false } });
    const choice = dialogue.nodes.find((node) => node.id === "choice")!;
    expect(visiblePlaybackOptions(choice, target.variables, () => false).map((option) => option.id)).toEqual(["visible"]);
  });

  it("uses the same variable write boundaries as the server runtime", () => {
    expect(applyPlaybackWrites({ score: 1 }, [{ key: "score", op: "add", value: 2 }])).toEqual({ score: 3 });
    expect(() => applyPlaybackWrites({}, [{ key: "missing", op: "set", value: 1 }])).toThrow(/变量未声明/);
    expect(() => applyPlaybackWrites({ score: 1 }, [{ key: "score", op: "add", value: "x" }])).toThrow(/数字变量/);
  });
});
