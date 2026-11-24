import { describe, expect, it } from "vitest";
import {
  addDialogue, addLevel, createStarterClassic, moveLevel, patchNode, referencedIds,
  removeDialogue, removeLevel, removeNode, removeSpeaker, renameNode, setC2wMode, setLevelChallenge,
  updateCourse, updateDialogue, updateLevel, updateSpeaker,
} from "../../apps/editor/src/classic/model";
import { formatArgv, parseArgv } from "../../apps/editor/src/classic/argv";
import { serializeClassic } from "../../apps/editor/src/classic/serialize";
import { validateClassicDocument } from "../../apps/editor/src/classic/validate";

function withLevel() {
  return addLevel(createStarterClassic());
}

describe("classic level editor model", () => {
  it("starts with a valid, previewable intro level", () => {
    const doc = createStarterClassic();
    expect(doc.course.levelOrder).toEqual(["l_intro"]);
    expect(doc.levels.l_intro).toMatchObject({
      chapterId: "ch_main",
      challenge: { challengeId: "ch_first" },
      dialogue: { introDialogueId: "d01_intro" },
    });
    expect(doc.dialogues.d01_intro?.nodes[0]).toMatchObject({ type: "line", speakerId: "mentor" });
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("toggles the course-level c2w switch and serializes it into course.json", () => {
    let doc = createStarterClassic();
    const challenge = JSON.parse(doc.files["challenges/ch_first.json"]!);
    doc.files["challenges/ch_first.json"] = JSON.stringify({
      ...challenge,
      c2w: { command: ["sh", "-c", "sh /workspace/answer.sh"] },
    });
    doc = updateCourse(doc, { c2wMode: true });
    expect(doc.course.c2wMode).toBe(true);
    expect(validateClassicDocument(doc)).toEqual([]);
    expect(JSON.parse(serializeClassic(doc)["classic/course.json"]!).c2wMode).toBe(true);
  });

  it("creates shell challenges with term/script mode", () => {
    let doc = createStarterClassic();
    const starter = JSON.parse(doc.files["challenges/ch_first.json"]!);
    doc.files["challenges/ch_first.json"] = JSON.stringify({ ...starter, lang: "shell", mode: "term", termMode: "script" });
    doc = updateCourse(doc, { langs: ["shell"] });
    doc = addLevel(doc);
    const challenge = JSON.parse(doc.files["challenges/ch_l01.json"]!);
    expect(challenge.lang).toBe("shell");
    expect(challenge.mode).toBe("term");
    expect(challenge.termMode).toBe("script");
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("seeds c2w commands for every challenge and round-trips shell-like argv text", () => {
    const doc = setC2wMode(addLevel(createStarterClassic()), true);
    expect(doc.course.c2wMode).toBe(true);
    expect(validateClassicDocument(doc)).toEqual([]);
    for (const level of Object.values(doc.levels)) {
      if (!level.challenge) continue;
      const challenge = JSON.parse(doc.files[`challenges/${level.challenge.challengeId}.json`]!);
      expect(challenge.c2w.command.length).toBeGreaterThan(0);
    }
    const argv = ["sh", "-c", "printf '200 OK\\n'"];
    expect(parseArgv(formatArgv(argv))).toEqual(argv);
  });

  it("adds, updates, reorders and removes levels while keeping levelOrder in sync", () => {
    let doc = createStarterClassic();
    doc = addLevel(doc);
    doc = addLevel(doc);
    expect(doc.course.levelOrder).toEqual(["l_intro", "l01", "l02"]);
    expect(Object.keys(doc.levels)).toEqual(["l_intro", "l01", "l02"]);
    expect(doc.levels.l01?.challenge).toEqual({ challengeId: "ch_l01" });
    expect(doc.levels.l02?.challenge).toEqual({ challengeId: "ch_l02" });
    expect(referencedIds(doc)).toEqual({ challenges: ["ch_first", "ch_l01", "ch_l02"] });

    doc = updateLevel(doc, "l01", { title: "第一关" });
    expect(doc.levels.l01?.title).toBe("第一关");
    doc = moveLevel(doc, "l01", 1);
    expect(doc.course.levelOrder).toEqual(["l_intro", "l02", "l01"]);
    doc = moveLevel(doc, "l02", -1);
    expect(doc.course.levelOrder).toEqual(["l02", "l_intro", "l01"]);

    doc = removeLevel(doc, "l02");
    expect(doc.course.levelOrder).toEqual(["l_intro", "l01"]);
    expect(doc.levels.l02).toBeUndefined();
    expect(doc.files["challenges/ch_l02.json"]).toBeUndefined();
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("toggles a level-owned challenge and supports narrative-only levels", () => {
    let doc = addLevel(createStarterClassic());
    expect(doc.levels.l01?.challenge?.challengeId).toBe("ch_l01");
    const challenge = JSON.parse(doc.files["challenges/ch_l01.json"]!);
    doc.files["challenges/ch_l01.json"] = JSON.stringify({ ...challenge, template: "// authored\n" });
    expect(validateClassicDocument(doc)).toEqual([]);

    doc = setLevelChallenge(doc, "l01", false);
    expect(doc.levels.l01?.challenge).toBeUndefined();
    expect(doc.files["challenges/ch_l01.json"]).toBeDefined();
    expect(validateClassicDocument(doc)).toEqual([]);

    doc = setLevelChallenge(doc, "l01", true);
    expect(doc.levels.l01?.challenge).toEqual({ challengeId: "ch_l01" });
    expect(JSON.parse(doc.files["challenges/ch_l01.json"]!).testCases).toHaveLength(1);
    expect(JSON.parse(doc.files["challenges/ch_l01.json"]!).template).toBe("// authored\n");
    expect(validateClassicDocument(doc)).toEqual([]);

    doc = removeLevel(doc, "l01");
    expect(doc.files["challenges/ch_l01.json"]).toBeUndefined();
  });

  it("cleans up a disabled level challenge when the level is removed", () => {
    let doc = addLevel(createStarterClassic());
    doc = setLevelChallenge(doc, "l01", false);
    expect(doc.files["challenges/ch_l01.json"]).toBeDefined();
    doc = removeLevel(doc, "l01");
    expect(doc.files["challenges/ch_l01.json"]).toBeUndefined();
  });

  it("removes dialogue references from levels when a dialogue is deleted", () => {
    let doc = addDialogue(withLevel());
    const dialogueId = Object.keys(doc.dialogues)[0]!;
    doc = updateLevel(doc, "l01", { dialogue: { introDialogueId: dialogueId, outroDialogueId: dialogueId } });
    expect(validateClassicDocument(doc)).toEqual([]);

    doc = removeDialogue(doc, dialogueId);
    expect(doc.dialogues[dialogueId]).toBeUndefined();
    expect(doc.levels.l01?.dialogue).toEqual({});
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("supports project-level speaker portraits and choice options in dialogue nodes", () => {
    let doc = addDialogue(withLevel());
    const id = Object.keys(doc.dialogues)[0]!;
    doc = {
      ...doc,
      course: {
        ...doc.course,
        speakers: [
          { id: "mentor", name: "导师", portraitMediaId: "mentor" },
          { id: "hero", name: "主角" },
        ],
      },
      files: {
        ...doc.files,
        "media/mentor.png": "fake-png",
        "licenses/mentor.json": JSON.stringify({
          schemaVersion: 1, id: "lic_mentor", asset: "mentor",
          license: "CC-BY-4.0", author: "Test", source: "test",
          evidence: "test", registeredAt: "2026-11-29T00:00:00.000Z",
        }),
      },
      dialogues: {
        ...doc.dialogues,
        [id]: {
          ...doc.dialogues[id]!,
          nodes: [
            { id: "n1", type: "line", speakerId: "mentor", text: "欢迎。", next: "n2" },
            {
              id: "n2", type: "choice", speakerId: "mentor", prompt: "准备好了吗？",
              options: [
                { id: "yes", text: "准备好了", next: "n3" },
                { id: "no", text: "还没", next: "n3" },
              ],
            },
            { id: "n3", type: "end" },
          ],
        },
      },
    };
    expect(validateClassicDocument(doc)).toEqual([]);
    expect(doc.course.speakers[0]?.portraitMediaId).toBe("mentor");
    const choice = doc.dialogues[id]?.nodes.find((node) => node.type === "choice");
    expect(choice && choice.type === "choice" ? choice.options.map((o) => o.id) : []).toEqual(["yes", "no"]);
  });

  it("renames a project-level speaker across every dialogue and clears speakerId on removal", () => {
    let doc = addDialogue(addDialogue(withLevel()));
    const [first, second] = Object.keys(doc.dialogues);
    doc = updateSpeaker(doc, "mentor", { id: "guide", name: "引路人" });
    for (const dialogueId of [first, second]) {
      expect(doc.dialogues[dialogueId!]?.nodes.some((node) => "speakerId" in node && node.speakerId === "guide")).toBe(true);
      expect(doc.dialogues[dialogueId!]?.nodes.some((node) => "speakerId" in node && node.speakerId === "mentor")).toBe(false);
    }
    expect(validateClassicDocument(doc)).toEqual([]);
    doc = removeSpeaker(doc, "guide");
    for (const dialogueId of [first, second]) {
      expect(doc.dialogues[dialogueId!]?.nodes.some((node) => "speakerId" in node && node.speakerId)).toBe(false);
    }
    expect(doc.course.speakers).toEqual([]);
    expect(validateClassicDocument(doc)).toEqual([]);
  });
});

describe("classic dialogue graph validation", () => {
  it("flags cycles and unreachable nodes", () => {
    let doc = addDialogue(withLevel());
    const id = Object.keys(doc.dialogues)[0]!;
    doc = patchNode(doc, id, "n1", { next: "n1" });
    const issues = validateClassicDocument(doc);
    const messages = issues.filter((issue) => issue.path === `classic/dialogues/${id}.json`)
      .map((issue) => issue.message);
    expect(messages.some((message) => message.includes("对话图存在环"))).toBe(true);
    expect(messages.some((message) => message.includes("孤立节点不可达"))).toBe(true);
  });

  it("rewires incoming edges and the start pointer when renaming a node", () => {
    let doc = addDialogue(withLevel());
    const id = Object.keys(doc.dialogues)[0]!;
    doc = renameNode(doc, id, "n2", "finish");
    const dialogue = doc.dialogues[id]!;
    expect(dialogue.nodes.map((node) => node.id)).toEqual(["n1", "finish"]);
    expect(dialogue.nodes[0]).toMatchObject({ next: "finish" });
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("removes a node and rewires line, choice, branch and set incoming edges", () => {
    let doc = addDialogue(withLevel());
    const id = Object.keys(doc.dialogues)[0]!;
    doc = {
      ...doc,
      course: { ...doc.course, variables: { score: 0 } },
      dialogues: {
        ...doc.dialogues,
        [id]: {
          ...doc.dialogues[id]!,
          nodes: [
            { id: "n1", type: "choice", prompt: "继续？", options: [
              { id: "direct", text: "直接结束", next: "n2" },
              { id: "detour", text: "绕路", next: "n3" },
            ] },
            { id: "n2", type: "line", text: "删除我。", next: "n6" },
            { id: "n3", type: "branch", cases: [
              { condition: { kind: "levelPassed", levelId: "l01" }, next: "n2" },
              { condition: { kind: "levelPassed", levelId: "l01" }, next: "n4" },
            ], elseNext: "n5" },
            { id: "n4", type: "line", text: "也回到 n2。", next: "n2" },
            { id: "n5", type: "set", writes: [{ key: "score", op: "set", value: 1 }], next: "n2" },
            { id: "n6", type: "end" },
          ],
        },
      },
    };
    expect(validateClassicDocument(doc)).toEqual([]);

    doc = removeNode(doc, id, "n2");
    const dialogue = doc.dialogues[id]!;
    expect(dialogue.nodes.map((node) => node.id)).toEqual(["n1", "n3", "n4", "n5", "n6"]);
    expect(dialogue.nodes[0]).toMatchObject({ type: "choice", options: [
      { next: "n6" }, { next: "n3" },
    ] });
    expect(dialogue.nodes[1]).toMatchObject({ type: "branch", cases: [
      { next: "n6" }, { next: "n4" },
    ], elseNext: "n5" });
    expect(dialogue.nodes[2]).toMatchObject({ type: "line", next: "n6" });
    expect(dialogue.nodes[3]).toMatchObject({ type: "set", next: "n6" });
    expect(validateClassicDocument(doc)).toEqual([]);
  });

  it("moves the start pointer when the start node is deleted and protects end nodes", () => {
    let doc = addDialogue(withLevel());
    const id = Object.keys(doc.dialogues)[0]!;
    doc = removeNode(doc, id, "n1");
    expect(doc.dialogues[id]?.startNodeId).toBe("n2");
    expect(doc.dialogues[id]?.nodes.map((node) => node.id)).toEqual(["n2"]);
    expect(validateClassicDocument(doc)).toEqual([]);

    expect(removeNode(doc, id, "n2")).toBe(doc);
    const endOnly = updateDialogue(doc, id, {
      startNodeId: "finish",
      nodes: [{ id: "finish", type: "end" }],
    });
    expect(removeNode(endOnly, id, "finish")).toBe(endOnly);
  });

  it("flags missing variables and level refs in conditions", () => {
    let doc = withLevel();
    doc = updateLevel(doc, "l01", {
      unlock: { kind: "condition", conditions: [{ kind: "var", key: "ghost", op: "eq", value: true }] },
    });
    let issues = validateClassicDocument(doc);
    expect(issues.map((issue) => issue.code)).toContain("CLASSIC_VARIABLE_INVALID");
    expect(issues.map((issue) => issue.code)).toContain("CLASSIC_UNLOCK_INVALID");

    doc = updateLevel(doc, "l01", {
      unlock: { kind: "condition", conditions: [{ kind: "levelPassed", levelId: "missing" }] },
    });
    issues = validateClassicDocument(doc);
    expect(issues.some((issue) => issue.code === "CLASSIC_UNLOCK_INVALID" && issue.message.includes("引用不存在"))).toBe(true);
  });
});
