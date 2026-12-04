import { describe, expect, it } from "vitest";
import { addDialogue, addLevel, createStarterClassic, setCourseLanguages, setLevelChallenge, updateCourse, updateLevel } from "../../apps/editor/src/classic/model";
import { serializeClassic } from "../../apps/editor/src/classic/serialize";
import { parseClassicPreviewPack } from "../../apps/web/src/classic-preview-data";
import { classicChallengeLanguages } from "../../src/lib/classic/languages";
import {
  CLASSIC_PREVIEW_DOCUMENT, CLASSIC_PREVIEW_READY, isClassicPreviewMessage,
} from "../../src/lib/classic/preview-protocol";

function draftPack() {
  let doc = createStarterClassic();
  doc = addLevel(doc);
  doc = addLevel(doc);
  doc = addDialogue(doc);
  const dialogueId = Object.keys(doc.dialogues).at(-1)!;
  doc = updateLevel(doc, "l01", { dialogue: { introDialogueId: dialogueId } });
  return { doc, dialogueId, files: serializeClassic(doc) };
}

describe("classic editor preview handshake", () => {
  it("accepts only versioned, data-only preview messages", () => {
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_READY, v: 1 })).toBe(true);
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_DOCUMENT, v: 1, files: { "classic/course.json": "{}" } })).toBe(true);
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_DOCUMENT, v: 1, files: { "classic/course.json": "{}" }, nodeId: "n1" })).toBe(true);
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_DOCUMENT, v: 1, files: { "classic/course.json": "{}" }, nodeId: 1 })).toBe(false);
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_DOCUMENT, v: 1, files: { "classic/course.json": 1 } })).toBe(false);
    expect(isClassicPreviewMessage({ type: CLASSIC_PREVIEW_DOCUMENT, v: 2, files: {} })).toBe(false);
    expect(isClassicPreviewMessage(null)).toBe(false);
  });

  it("builds the real outline and level detail from a serialized draft pack", () => {
    const { files, dialogueId } = draftPack();
    const parsed = parseClassicPreviewPack(files);
    expect(parsed.error).toBeUndefined();
    const data = parsed.data!;
    expect(data.course.kind).toBe("classic");
    expect(data.outline.levels.map((level) => level.id)).toEqual(["l_intro", "l01", "l02"]);
    expect(data.outline.levels.every((level) => level.status === "in_progress")).toBe(true);
    expect(data.outline.chapters[0]).toMatchObject({ id: "ch_main", total: 3, completed: 0 });
    expect(data.outline.progress).toMatchObject({ completed: 0, total: 3 });

    const detail = data.levels.l01!;
    expect(detail.challenge?.template).toContain("TODO");
    expect(detail.testCases[0]).toMatchObject({ id: "t1", expected: "hello\n", visibility: "public" });
    expect(detail.dialogues.intro?.id).toBe(dialogueId);
    expect(data.dialogues[dialogueId]?.id).toBe(dialogueId);
  });

  it("carries the per-level course document into preview detail", () => {
    let doc = createStarterClassic();
    doc = updateLevel(doc, "l_intro", { teacherContent: "## 文档\n\n先阅读再答题。" });
    const data = parseClassicPreviewPack(serializeClassic(doc)).data!;
    expect(data.levels.l_intro?.level.teacherContent).toBe("## 文档\n\n先阅读再答题。");
  });

  it("previews shell term/script challenges", () => {    const doc = createStarterClassic();
    const challenge = JSON.parse(doc.files["challenges/ch_first.json"]!);
    doc.files["challenges/ch_first.json"] = JSON.stringify({
      ...challenge, lang: "shell", mode: "term", termMode: "script", template: "echo hello\n",
    });
    const data = parseClassicPreviewPack(serializeClassic(doc)).data!;
    expect(data.levels.l_intro?.challenge).toMatchObject({ lang: "shell", mode: "term", termMode: "script" });
  });

  it("keeps every course language available to the learner switch", () => {
    const doc = setCourseLanguages(createStarterClassic(), ["javascript", "python"]);
    const data = parseClassicPreviewPack(serializeClassic(doc)).data!;
    const challenge = data.levels.l_intro!.challenge!;
    expect(challenge.templates?.python).toContain("# TODO");
    expect(classicChallengeLanguages(data.outline.course.langs, challenge)).toEqual(["javascript", "python"]);
  });

  it("propagates the course-level c2w switch into the preview outline", () => {
    const doc = updateCourse(createStarterClassic(), { c2wMode: true });
    const data = parseClassicPreviewPack(serializeClassic(doc)).data!;
    expect(data.outline.course.c2wMode).toBe(true);
    expect(parseClassicPreviewPack(serializeClassic(createStarterClassic())).data!.outline.course.c2wMode).toBe(false);
  });

  it("previews a narrative-only level without a challenge or public judge", () => {
    let doc = addLevel(createStarterClassic());
    doc = setLevelChallenge(doc, "l01", false);
    const parsed = parseClassicPreviewPack(serializeClassic(doc));
    expect(parsed.error).toBeUndefined();
    const detail = parsed.data!.levels.l01!;
    expect(detail.challenge).toBeNull();
    expect(detail.testCases).toEqual([]);
    expect(parsed.data!.outline.levels.find((level) => level.id === "l01")?.lang).toBeUndefined();
  });

  it("previews the starter template before the author adds another level", () => {
    const parsed = parseClassicPreviewPack(serializeClassic(createStarterClassic()));
    expect(parsed.error).toBeUndefined();
    expect(parsed.data?.outline.levels.map((level) => level.id)).toEqual(["l_intro"]);
    expect(parsed.data?.levels.l_intro?.dialogues.intro?.id).toBe("d01_intro");
  });

  it("exposes draft media as data URLs and never forwards blob URLs", () => {
    const { files } = draftPack();
    files["media/mentor.png"] = "data:image/png;base64,AAAA";
    files["sounds/hello.ogg"] = "data:audio/ogg;base64,BBBB";
    files["media/blob.png"] = "blob:http://localhost/abc";
    const data = parseClassicPreviewPack(files).data!;
    expect(data.mediaUrls.images.mentor).toEqual(["data:image/png;base64,AAAA"]);
    expect(data.mediaUrls.audio.hello).toEqual(["data:audio/ogg;base64,BBBB"]);
    expect(data.mediaUrls.images.blob).toBeUndefined();
  });

  it("reports a readable error instead of throwing on an invalid course document", () => {
    const parsed = parseClassicPreviewPack({ "classic/course.json": "{}" });
    expect(parsed.data).toBeUndefined();
    expect(parsed.error).toContain("classic/course.json");
  });

  it("names the failing field in the preview error", () => {
    const files = serializeClassic(createStarterClassic());
    const course = JSON.parse(files["classic/course.json"]!) as Record<string, unknown>;
    files["classic/course.json"] = JSON.stringify({ ...course, langs: [] });
    const parsed = parseClassicPreviewPack(files);
    expect(parsed.data).toBeUndefined();
    expect(parsed.error).toContain("$.langs");
  });

  it("reports an empty project separately from an invalid course file", () => {
    const files = serializeClassic(createStarterClassic());
    const course = JSON.parse(files["classic/course.json"]!) as Record<string, unknown>;
    files["classic/course.json"] = JSON.stringify({ ...course, levelOrder: [] });
    const parsed = parseClassicPreviewPack(files);
    expect(parsed).toMatchObject({ empty: true });
    expect(parsed.data).toBeUndefined();
    expect(parsed.error).toBeUndefined();
  });
});
