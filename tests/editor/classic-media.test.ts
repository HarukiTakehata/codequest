import { describe, expect, it } from "vitest";
import { addLevel, createStarterClassic } from "../../apps/editor/src/classic/model";
import { addClassicMedia, resolveClassicPreviewMedia } from "../../apps/editor/src/classic/media";
import { serializeClassic } from "../../apps/editor/src/classic/serialize";
import { validateClassicPack } from "../../src/lib/classic/validate";
import { LICENSE_NAMES, licenseSchema } from "../../src/lib/course-format";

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
});
