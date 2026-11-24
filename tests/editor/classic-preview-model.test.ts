import { describe, expect, it } from "vitest";
import { addDialogue, addLevel, createStarterClassic, removeLevel, updateCourse, updateLevel } from "../../apps/editor/src/classic/model";
import { getClassicPreviewData, getClassicPreviewToc } from "../../apps/editor/src/components/classic/preview-model";

describe("classic student preview model", () => {
  it("resolves the selected level, challenge template and public cases", () => {
    const doc = addLevel(createStarterClassic());
    const data = getClassicPreviewData(doc, "l01");
    expect(data).not.toBeNull();
    expect(data?.level.id).toBe("l01");
    expect(data?.challenge?.lang).toBe("javascript");
    expect(data?.challenge?.template).toContain("TODO");
    expect(data?.testCases).toHaveLength(1);
    expect(data?.testCases[0]).toMatchObject({ id: "t1", stdin: "", expected: "hello\n" });
  });

  it("uses the first level for an unknown selection and exposes its intro dialogue", () => {
    let doc = addDialogue(addLevel(createStarterClassic()));
    const dialogueId = Object.keys(doc.dialogues).at(-1)!;
    const firstLevelId = doc.course.levelOrder[0]!;
    doc = updateLevel(doc, firstLevelId, { dialogue: { introDialogueId: dialogueId } });
    const data = getClassicPreviewData(doc, "missing");
    expect(data?.levelId).toBe(firstLevelId);
    expect(data?.introDialogueId).toBe(dialogueId);
    expect(data?.introDialogue?.id).toBe(dialogueId);
  });

  it("keeps the level preview usable when a challenge file is malformed", () => {
    const doc = addLevel(createStarterClassic());
    doc.files["challenges/ch_l01.json"] = "{invalid";
    const data = getClassicPreviewData(doc, "l01");
    expect(data?.level.id).toBe("l01");
    expect(data?.challenge).toBeNull();
    expect(data?.testCases).toHaveLength(0);
  });

  it("groups the contents by chapter order while preserving level order and global numbers", () => {
    let doc = removeLevel(createStarterClassic(), "l_intro");
    doc = addLevel(doc);
    doc = addLevel(doc);
    doc = addLevel(doc);
    doc = addLevel(doc);
    doc = updateCourse(doc, { chapters: [
      { id: "ch_second", title: "Second chapter" },
      { id: "ch_main", title: "First chapter" },
      { id: "ch_empty", title: "Empty chapter" },
    ] });
    doc = updateLevel(doc, "l01", { chapterId: "ch_main", title: "One" });
    doc = updateLevel(doc, "l02", { chapterId: "ch_second", title: "Two" });
    doc = updateLevel(doc, "l03", { chapterId: "ch_main", title: "Three" });
    doc = updateLevel(doc, "l04", { chapterId: "ch_missing", title: "Four" });

    expect(getClassicPreviewToc(doc)).toEqual([
      { id: "ch_second", title: "Second chapter", levels: [{ id: "l02", title: "Two", order: 2 }] },
      { id: "ch_main", title: "First chapter", levels: [
        { id: "l01", title: "One", order: 1 },
        { id: "l03", title: "Three", order: 3 },
      ] },
      { id: "ch_empty", title: "Empty chapter", levels: [] },
      { id: null, title: null, levels: [{ id: "l04", title: "Four", order: 4 }] },
    ]);
    expect(doc.course.levelOrder).toEqual(["l01", "l02", "l03", "l04"]);
  });

  it("keeps unassigned levels in the fallback group and ignores dangling order entries", () => {
    let doc = addLevel(addLevel(createStarterClassic()));
    doc = updateLevel(doc, "l02", { chapterId: "", title: "" });
    doc = updateCourse(doc, { levelOrder: ["l01", "l02", "missing"] });

    expect(getClassicPreviewToc(doc)).toEqual([
      { id: "ch_main", title: "第一章节", levels: [{ id: "l01", title: "新关卡 l01", order: 1 }] },
      { id: null, title: null, levels: [{ id: "l02", title: "l02", order: 2 }] },
    ]);
  });
});
