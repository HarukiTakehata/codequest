import { describe, expect, it } from "vitest";
import { addDialogue, addLevel, createStarterClassic, updateLevel } from "../../apps/editor/src/classic/model";
import { CLASSIC_MANIFEST_SCHEMA, parseClassicImport, serializeClassic } from "../../apps/editor/src/classic/serialize";
import { validateClassicDocument } from "../../apps/editor/src/classic/validate";
import { validateClassicPack } from "../../src/lib/classic/validate";

describe("classic pack import/export", () => {
  it("round-trips a course with one level and one dialogue", () => {
    let doc = addDialogue(addLevel(createStarterClassic()));
    const dialogueId = Object.keys(doc.dialogues)[0]!;
    doc = {
      ...doc,
      dialogues: {
        ...doc.dialogues,
        [dialogueId]: {
          ...doc.dialogues[dialogueId]!,
          speakers: doc.dialogues[dialogueId]!.speakers.map((speaker) => ({ ...speaker, subtitle: "编程引路人" })),
        },
      },
    };
    doc = updateLevel(doc, "l01", { dialogue: { introDialogueId: dialogueId } });
    const files = serializeClassic(doc);
    for (const path of [
      "classic/course.json", "classic/levels/l01.json", `classic/dialogues/${dialogueId}.json`,
      "challenges/ch_first.json", "judges/j_first_public.json",
    ]) expect(files, path).toHaveProperty(path);

    const imported = parseClassicImport(
      "course.classic.json",
      JSON.stringify({ schema: CLASSIC_MANIFEST_SCHEMA, files }),
      createStarterClassic(),
    );
    expect(serializeClassic(imported)).toEqual(files);
    expect(validateClassicDocument(imported)).toEqual([]);
  });

  it("rejects a JSON file that is neither a manifest nor a classic document", () => {
    expect(() => parseClassicImport("unknown.json", '{"hello":"world"}', createStarterClassic()))
      .toThrow(/不是 classic 课程文件/);
  });
});

describe("classic validation convergence", () => {
  it("uses the same issues as the Worker pack validator", () => {
    const doc = addDialogue(addLevel(createStarterClassic()));
    expect(validateClassicDocument(doc)).toEqual([]);

    const broken = updateLevel(doc, "l01", { challenge: { challengeId: "missing" } });
    const editorCodes = validateClassicDocument(broken).map((issue) => issue.code).sort();
    const workerCodes = validateClassicPack(serializeClassic(broken)).issues.map((issue) => issue.code).sort();
    expect(editorCodes).toEqual(workerCodes);
    expect(editorCodes).toContain("CHALLENGE_INVALID");
  });
});
