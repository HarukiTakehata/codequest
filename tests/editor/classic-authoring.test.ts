import { describe, expect, it } from "vitest";
import { addDialogue, addLevel, createStarterClassic, reorderDialogue, reorderLevel } from "../../apps/editor/src/classic/model";
import { readClassicChallenge, updateClassicChallenge } from "../../apps/editor/src/classic/challenge";
import { initialCodeForLanguage, templatePatchForLanguage } from "../../apps/editor/src/classic/language-templates";

describe("classic authoring", () => {
  it("reorders levels and dialogues without changing their content", () => {
    let doc = addLevel(addLevel(createStarterClassic()));
    expect(doc.course.levelOrder).toEqual(["l_intro", "l01", "l02"]);
    doc = reorderLevel(doc, "l02", "l01");
    expect(doc.course.levelOrder).toEqual(["l_intro", "l02", "l01"]);
    expect(doc.levels.l02?.id).toBe("l02");

    doc = addDialogue(addDialogue(doc));
    const before = Object.keys(doc.dialogues);
    doc = reorderDialogue(doc, before[1]!, before[0]!);
    const expected = [...before];
    expected.splice(1, 1);
    expected.unshift(before[1]!);
    expect(Object.keys(doc.dialogues)).toEqual(expected);
    expect(doc.dialogues[before[1]!]?.id).toBe(before[1]);
  });

  it("updates the challenge initial code used by the student preview", () => {
    const doc = updateClassicChallenge(addLevel(createStarterClassic()), "ch_first", { template: 'console.log("hello");\n' });
    expect(readClassicChallenge(doc, "ch_first")?.template).toBe('console.log("hello");\n');
    expect(JSON.parse(doc.files["challenges/ch_first.json"]!).template).toBe('console.log("hello");\n');
  });

  it("keeps independent initial code for every course language", () => {
    const challenge = readClassicChallenge(addLevel(createStarterClassic()), "ch_first")!;
    expect(initialCodeForLanguage(challenge, "python")).toContain("# TODO");
    const patch = templatePatchForLanguage(challenge, "python", 'print("hello")\n');
    const updated = { ...challenge, ...patch };
    expect(initialCodeForLanguage(updated, "javascript")).toBe(challenge.template);
    expect(initialCodeForLanguage(updated, "python")).toBe('print("hello")\n');
    expect(updated.template).toBe(challenge.template);
  });
});
