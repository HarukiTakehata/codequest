import { describe, expect, it } from "vitest";
import {
  addLevel, createStarterClassic, patchNode, updateDialogue, updateSpeaker,
} from "../../apps/editor/src/classic/model";
import {
  addClassicMedia, classicMediaEditIssue, classicMediaLicense, classicMediaPathForId, classicMediaReferences,
  classicMediaSize, editClassicMedia, mediaIdForPath, removeClassicMedia, resolveClassicPreviewMedia,
} from "../../apps/editor/src/classic/media";
import { serializeClassic } from "../../apps/editor/src/classic/serialize";
import { validateClassicPack } from "../../src/lib/classic/validate";
import { LICENSE_NAMES, licenseDisplayName, licenseSchema } from "../../src/lib/course-format";

describe("classic media upload", () => {
  it("stores uploaded bytes and a matching license in the classic pack", () => {
    const doc = addClassicMedia(addLevel(createStarterClassic()), {
      mediaId: "mentor",
      path: "media/mentor.png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC0-1.0", author: "CodeQuest", source: "https://example.test" },
    });
    expect(doc.files["media/mentor.png"]).toBe("data:image/png;base64,iVBORw0KGgo=");
    const license = JSON.parse(doc.files["licenses/lic-mentor.json"]!);
    expect(license).toMatchObject({ schemaVersion: 1, asset: "mentor", license: "CC0-1.0", author: "CodeQuest" });
    const pack = serializeClassic(doc);
    expect(pack["media/mentor.png"]).toBe(doc.files["media/mentor.png"]);
    expect(validateClassicPack(pack).ok).toBe(true);
  });

  it("accepts ARR and the expanded CC license list without extra evidence", () => {
    expect(LICENSE_NAMES).toContain("ARR");
    expect(licenseDisplayName("ARR")).toBe("All Rights Reserved");
    expect(licenseDisplayName("CC0-1.0")).toBe("CC0-1.0");
    expect(licenseDisplayName("Custom-License")).toBe("Custom-License");
    expect(LICENSE_NAMES).toContain("CC-BY-SA-4.0");
    expect(LICENSE_NAMES).toContain("CC-BY-NC-ND-4.0");
    for (const license of LICENSE_NAMES) {
      expect(licenseSchema.safeParse({
        schemaVersion: 1, id: "lic-test", asset: "test", license,
        author: "Author", source: "https://example.test", registeredAt: "2026-11-29T00:00:00.000Z",
      }).success).toBe(true);
    }
  });

  it("stores an undeclared upload as ARR without visible attribution fields", () => {
    const doc = addClassicMedia(addLevel(createStarterClassic()), {
      mediaId: "private",
      path: "media/private.png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "private", license: "ARR", author: "未声明", source: "未声明" },
    });
    expect(JSON.parse(doc.files["licenses/lic-private.json"]!)).toMatchObject({ license: "ARR", author: "未声明", source: "未声明" });
    expect(validateClassicPack(serializeClassic(doc)).ok).toBe(true);
  });

  it("resolves uploaded pack bytes without requesting external or missing media paths", () => {
    const doc = addClassicMedia(addLevel(createStarterClassic()), {
      mediaId: "mentor",
      path: "media/mentor.png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC0-1.0", author: "Test", source: "test" },
    });
    expect(resolveClassicPreviewMedia(doc, "mentor")).toBe(doc.files["media/mentor.png"]);
    expect(resolveClassicPreviewMedia(doc, "media/mentor.png")).toBe(doc.files["media/mentor.png"]);
    expect(resolveClassicPreviewMedia(doc, "https://example.test/mentor.png")).toBeNull();
    expect(resolveClassicPreviewMedia(doc, "missing")).toBeNull();
    expect(resolveClassicPreviewMedia({ ...doc, files: { "media/remote.png": "https://example.test/remote.png" } }, "remote")).toBeNull();
  });

  it("writes voice files under sounds and keeps custom-license evidence", () => {
    const doc = addClassicMedia(addLevel(createStarterClassic()), {
      mediaId: "voice/intro",
      path: "sounds/voice/intro.ogg",
      dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { asset: "voice/intro", license: "LicenseRef-Test", author: "Author", source: "https://example.test", evidence: "https://example.test/license" },
    });
    expect(doc.files["sounds/voice/intro.ogg"]).toContain("data:audio/ogg");
    expect(JSON.parse(doc.files["licenses/lic-voice-intro.json"]!).evidence).toBe("https://example.test/license");
  });

  it("derives media ids, license metadata and preview sizes from pack paths", () => {
    expect(mediaIdForPath("media/voice/intro.ogg")).toBe("voice/intro");
    expect(mediaIdForPath("sounds/theme.mp3")).toBe("theme");
    expect(classicMediaSize("data:text/plain;base64,aGVsbG8=")).toBe(5);
    expect(classicMediaSize("plain text")).toBe(10);

    const doc = addClassicMedia(addLevel(createStarterClassic()), {
      mediaId: "mentor",
      path: "media/mentor.png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC-BY-4.0", author: "CodeQuest", source: "https://example.test/mentor" },
    });
    expect(classicMediaLicense(doc, "media/mentor.png")).toMatchObject({
      asset: "mentor", license: "CC-BY-4.0", author: "CodeQuest", source: "https://example.test/mentor",
    });
    expect(classicMediaLicense(doc, "media/missing.png")).toBeNull();
  });

  it("lists authored references before deleting an asset", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "mentor", path: "media/mentor.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = addClassicMedia(doc, {
      mediaId: "voice/intro", path: "sounds/voice/intro.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { asset: "voice/intro", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = updateSpeaker(doc, "mentor", { portraitMediaId: "mentor" });
    doc = updateDialogue(doc, "d01_intro", { backgroundMediaId: "mentor" });
    doc = patchNode(doc, "d01_intro", "n1", { voiceMediaId: "voice/intro" });

    expect(classicMediaReferences(doc, "media/mentor.png")).toEqual([
      { kind: "speaker-portrait", speakerId: "mentor", name: "导师" },
      { kind: "dialogue-background", dialogueId: "d01_intro", title: "开场对话" },
    ]);
    expect(classicMediaReferences(doc, "sounds/voice/intro.ogg")).toEqual([
      { kind: "dialogue-voice", dialogueId: "d01_intro", title: "开场对话", nodeId: "n1" },
    ]);
  });

  it("removes media bytes, its license, and the references that only it served", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "mentor", path: "media/mentor.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = addClassicMedia(doc, {
      mediaId: "voice/intro", path: "sounds/voice/intro.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { asset: "voice/intro", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = updateSpeaker(doc, "mentor", { portraitMediaId: "mentor" });
    doc = updateDialogue(doc, "d01_intro", { backgroundMediaId: "mentor" });
    doc = patchNode(doc, "d01_intro", "n1", { voiceMediaId: "voice/intro" });

    doc = removeClassicMedia(doc, "media/mentor.png");
    expect(doc.files["media/mentor.png"]).toBeUndefined();
    expect(doc.files["licenses/lic-mentor.json"]).toBeUndefined();
    expect(doc.course.speakers.find((speaker) => speaker.id === "mentor")?.portraitMediaId).toBeUndefined();
    expect(doc.dialogues.d01_intro?.backgroundMediaId).toBeUndefined();
    expect(doc.files["sounds/voice/intro.ogg"]).toBeDefined();
    expect(doc.files["licenses/lic-voice-intro.json"]).toBeDefined();

    doc = removeClassicMedia(doc, "sounds/voice/intro.ogg");
    expect(doc.files["licenses/lic-voice-intro.json"]).toBeUndefined();
    expect(doc.dialogues.d01_intro?.nodes[0]).not.toHaveProperty("voiceMediaId");
    expect(validateClassicPack(serializeClassic(doc)).ok).toBe(true);
  });

  it("keeps shared licenses and references while another file serves the same media id", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "dup", path: "media/dup.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "dup", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = addClassicMedia(doc, {
      mediaId: "dup", path: "media/dup.webp", dataUrl: "data:image/webp;base64,UklGRg==",
      license: { asset: "dup", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = updateSpeaker(doc, "mentor", { portraitMediaId: "dup" });

    doc = removeClassicMedia(doc, "media/dup.png");
    expect(doc.files["media/dup.webp"]).toBeDefined();
    expect(doc.files["licenses/lic-dup.json"]).toBeDefined();
    expect(doc.course.speakers.find((speaker) => speaker.id === "mentor")?.portraitMediaId).toBe("dup");

    doc = removeClassicMedia(doc, "media/dup.webp");
    expect(doc.files["licenses/lic-dup.json"]).toBeUndefined();
    expect(doc.course.speakers.find((speaker) => speaker.id === "mentor")?.portraitMediaId).toBeUndefined();
  });

  it("removes pack-level license records once no media from that pack remains", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "voice/a", path: "sounds/voice/a.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { pack: "voice", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = addClassicMedia(doc, {
      mediaId: "voice/b", path: "sounds/voice/b.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { pack: "voice", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = patchNode(doc, "d01_intro", "n1", { voiceMediaId: "voice/a" });

    doc = removeClassicMedia(doc, "sounds/voice/a.ogg");
    expect(doc.dialogues.d01_intro?.nodes[0]).not.toHaveProperty("voiceMediaId");
    expect(Object.keys(doc.files).filter((path) => path.startsWith("licenses/")).length).toBeGreaterThan(0);

    doc = removeClassicMedia(doc, "sounds/voice/b.ogg");
    expect(Object.keys(doc.files).filter((path) => path.startsWith("licenses/"))).toHaveLength(0);
  });

  it("renames media ids, moves the path and license, and rewires every reference", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "old/voice", path: "sounds/old/voice.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { asset: "old/voice", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = updateSpeaker(doc, "mentor", { portraitMediaId: "old/voice" });
    doc = updateDialogue(doc, "d01_intro", { backgroundMediaId: "old/voice" });
    doc = patchNode(doc, "d01_intro", "n1", { voiceMediaId: "old/voice" });

    expect(classicMediaPathForId("sounds/old/voice.ogg", "new/voice")).toBe("sounds/new/voice.ogg");
    expect(classicMediaPathForId("media/old.png", "new")).toBe("media/new.png");
    expect(classicMediaEditIssue(doc, "sounds/old/voice.ogg", "Bad ID")).toBe("invalid");
    expect(classicMediaEditIssue(doc, "sounds/old/voice.ogg", "old/voice")).toBeNull();

    doc = editClassicMedia(doc, "sounds/old/voice.ogg", {
      mediaId: "new/voice", license: "CC-BY-4.0", author: "New Author", source: "https://example.test/new",
    });
    expect(doc.files["sounds/old/voice.ogg"]).toBeUndefined();
    expect(doc.files["sounds/new/voice.ogg"]).toContain("data:audio/ogg");
    expect(doc.files["licenses/lic-old-voice.json"]).toBeUndefined();
    expect(classicMediaLicense(doc, "sounds/new/voice.ogg")).toMatchObject({
      asset: "new/voice", license: "CC-BY-4.0", author: "New Author", source: "https://example.test/new",
    });
    expect(doc.course.speakers.find((speaker) => speaker.id === "mentor")?.portraitMediaId).toBe("new/voice");
    expect(doc.dialogues.d01_intro?.backgroundMediaId).toBe("new/voice");
    expect(doc.dialogues.d01_intro?.nodes[0]).toMatchObject({ voiceMediaId: "new/voice" });
    expect(validateClassicPack(serializeClassic(doc)).ok).toBe(true);
  });

  it("rejects rename conflicts and edits only the license when the id is unchanged", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "mentor", path: "media/mentor.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=",
      license: { asset: "mentor", license: "CC0-1.0", author: "Test", source: "test" },
    });
    doc = addClassicMedia(doc, {
      mediaId: "voice", path: "sounds/voice.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { asset: "voice", license: "CC0-1.0", author: "Test", source: "test" },
    });
    expect(classicMediaEditIssue(doc, "media/mentor.png", "voice")).toBe("conflict");
    const unchanged = editClassicMedia(doc, "media/mentor.png", {
      mediaId: "voice", license: "ARR", author: "A", source: "S",
    });
    expect(unchanged).toBe(doc);

    const edited = editClassicMedia(doc, "media/mentor.png", {
      mediaId: "mentor", license: "CC-BY-4.0", author: "Updated", source: "https://example.test/updated",
    });
    expect(edited.files["media/mentor.png"]).toBe(doc.files["media/mentor.png"]);
    expect(classicMediaLicense(edited, "media/mentor.png")).toMatchObject({
      license: "CC-BY-4.0", author: "Updated", source: "https://example.test/updated",
    });
  });

  it("creates an asset-specific license when renaming beyond a pack-level license", () => {
    let doc = createStarterClassic();
    doc = addClassicMedia(doc, {
      mediaId: "voice/intro", path: "sounds/voice/intro.ogg", dataUrl: "data:audio/ogg;base64,T2dnUw==",
      license: { pack: "voice", license: "CC0-1.0", author: "Pack Author", source: "https://example.test/pack" },
    });
    doc = editClassicMedia(doc, "sounds/voice/intro.ogg", {
      mediaId: "theme", license: "CC0-1.0", author: "Pack Author", source: "https://example.test/pack",
    });
    expect(classicMediaLicense(doc, "sounds/theme.ogg")).toMatchObject({
      asset: "theme", license: "CC0-1.0", author: "Pack Author",
    });
    const result = validateClassicPack(serializeClassic(doc));
    expect(result.ok).toBe(true);
  });
});
