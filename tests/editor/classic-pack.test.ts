import { describe, expect, it } from "vitest";
import { addDialogue, addLevel, createStarterClassic, updateLevel, updateSpeaker } from "../../apps/editor/src/classic/model";
import { CLASSIC_MANIFEST_SCHEMA, classicDocumentFromFiles, parseClassicImport, serializeClassic } from "../../apps/editor/src/classic/serialize";
import { validateClassicDocument } from "../../apps/editor/src/classic/validate";
import { validateClassicPack } from "../../src/lib/classic/validate";

describe("classic pack import/export", () => {
  it("round-trips a course with one level and one dialogue", () => {
    let doc = addDialogue(addLevel(createStarterClassic()));
    const dialogueId = Object.keys(doc.dialogues)[0]!;
    doc = updateSpeaker(doc, "mentor", { subtitle: "编程引路人" });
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

  it("rebuilds a published classic pack for re-editing, ignoring sealed files and binary media", () => {
    const doc = addDialogue(addLevel(createStarterClassic()));
    const files = {
      ...serializeClassic(doc),
      "sealed/judges/secret.json": JSON.stringify({ id: "secret" }),
      "media/hash.png": "data:image/png;base64,AAAA",
      "licenses/lic-demo.json": JSON.stringify({ schemaVersion: 1, id: "lic-demo", asset: "pic", license: "CC0-1.0", author: "A", source: "local", registeredAt: "2026-01-01T00:00:00.000Z" }),
    };
    const restored = classicDocumentFromFiles(files);
    expect(restored.course).toEqual(doc.course);
    expect(Object.keys(restored.levels)).toEqual(Object.keys(doc.levels));
    expect(Object.keys(restored.dialogues)).toEqual(Object.keys(doc.dialogues));
    expect(restored.files["media/hash.png"]).toBe(files["media/hash.png"]);
    expect(restored.files["sealed/judges/secret.json"]).toBeUndefined();
  });

  it("creates distinct starter identities for multiple local courses", () => {
    const first = createStarterClassic({ id: "classic-a", title: "A" });
    const second = createStarterClassic({ id: "classic-b", slug: "course-b", title: "B" });
    expect(first.course.id).toBe("classic-a");
    expect(first.course.slug).toBe("classic-a");
    expect(second.course.id).toBe("classic-b");
    expect(second.course.slug).toBe("course-b");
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
