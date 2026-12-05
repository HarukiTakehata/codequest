import { describe, expect, it } from "vitest";
import {
  applyPlaybackWrites,
  evaluatePlaybackCondition,
  resolveGuideSkipTarget,
  resolvePlaybackTarget,
  visiblePlaybackOptions,
  type DialoguePlaybackDialogue,
  type DialoguePlaybackNode,
} from "../../packages/classic-dialogue-ui/src/playback";
import { evaluateCondition } from "../../src/lib/classic/conditions";

const dialogue: DialoguePlaybackDialogue = {
  id: "d01",
  startNodeId: "set",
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

  it("skips every consecutive guide line and resolves hidden set/branch nodes", () => {
    const guided: DialoguePlaybackDialogue = {
      id: "guided",
      startNodeId: "n1",
      typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 0 },
      nodes: [
        { id: "n1", type: "line", text: "一", next: "n2" },
        { id: "n2", type: "line", text: "二", next: "set" },
        { id: "set", type: "set", writes: [{ key: "score", op: "add", value: 1 }], next: "n3" },
        { id: "n3", type: "line", text: "三", next: "n4" },
        { id: "n4", type: "line", text: "四", next: "end" },
        { id: "end", type: "end" },
      ],
    };
    const guideIds = new Set(["n1", "n2", "n3"]);
    const isGuideNode = (node: DialoguePlaybackNode) => guideIds.has(node.id);
    expect(resolveGuideSkipTarget(guided, "n2", { score: 0 }, [], () => false, isGuideNode)).toMatchObject({
      nodeId: "n4", done: false, variables: { score: 1 },
    });
    expect(resolveGuideSkipTarget(guided, "n3", { score: 0 }, [], () => false, isGuideNode)).toMatchObject({
      nodeId: "n4", done: false,
    });
  });

  it("stops guide skipping at the first non-guide line or dialogue end", () => {
    const guided: DialoguePlaybackDialogue = {
      id: "guided",
      startNodeId: "n1",
      typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 0 },
      nodes: [
        { id: "n1", type: "line", text: "一", next: "n2" },
        { id: "n2", type: "line", text: "二", next: "n3" },
        { id: "n3", type: "line", text: "三", next: "end" },
        { id: "end", type: "end" },
      ],
    };
    const isGuideNode = (node: DialoguePlaybackNode) => node.id === "n2";
    expect(resolveGuideSkipTarget(guided, "n2", {}, [], () => false, isGuideNode)).toMatchObject({
      nodeId: "n3", done: false,
    });
    expect(resolveGuideSkipTarget(guided, "n3", {}, [], () => false, () => true)).toMatchObject({
      nodeId: "end", done: true,
    });
  });
});
