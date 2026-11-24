import { describe, expect, it } from "vitest";
import { AUDIO_EXTS, IMAGE_EXTS, resolveClassicMediaCandidates } from "../../apps/web/src/classic-media";

describe("classic media URL resolution", () => {
  it("uses the exact package path and never probes missing alternatives", () => {
    const paths = { mentor: ["sounds/mentor.png"], intro: ["media/intro.ogg"] };
    expect(resolveClassicMediaCandidates("course id", "mentor", IMAGE_EXTS, paths)).toEqual([
      "/api/v1/courses/course%20id/files/sounds/mentor.png",
    ]);
    expect(resolveClassicMediaCandidates("course id", "intro", AUDIO_EXTS, paths)).toEqual([
      "/api/v1/courses/course%20id/files/media/intro.ogg",
    ]);
  });

  it("selects only the requested media kind when an id has multiple files", () => {
    const paths = { guide: ["media/guide.png", "sounds/guide.ogg"] };
    expect(resolveClassicMediaCandidates("demo", "guide", IMAGE_EXTS, paths)).toEqual([
      "/api/v1/courses/demo/files/media/guide.png",
    ]);
    expect(resolveClassicMediaCandidates("demo", "guide", AUDIO_EXTS, paths)).toEqual([
      "/api/v1/courses/demo/files/sounds/guide.ogg",
    ]);
  });

  it("does not issue requests for unknown ids or external hotlinks", () => {
    expect(resolveClassicMediaCandidates("demo", "missing", IMAGE_EXTS, {})).toEqual([]);
    expect(resolveClassicMediaCandidates("demo", "https://example.test/mentor.png", IMAGE_EXTS, {})).toEqual([]);
    expect(resolveClassicMediaCandidates("demo", "//example.test/mentor.png", IMAGE_EXTS, {})).toEqual([]);
  });

  it("keeps the legacy probe only when an older server omitted the media map", () => {
    expect(resolveClassicMediaCandidates("demo", "mentor", IMAGE_EXTS)).toEqual([
      "/api/v1/courses/demo/files/media/mentor.png",
      "/api/v1/courses/demo/files/media/mentor.webp",
      "/api/v1/courses/demo/files/media/mentor.jpg",
      "/api/v1/courses/demo/files/media/mentor.jpeg",
      "/api/v1/courses/demo/files/media/mentor.svg",
      "/api/v1/courses/demo/files/media/mentor.gif",
      "/api/v1/courses/demo/files/sounds/mentor.png",
      "/api/v1/courses/demo/files/sounds/mentor.webp",
      "/api/v1/courses/demo/files/sounds/mentor.jpg",
      "/api/v1/courses/demo/files/sounds/mentor.jpeg",
      "/api/v1/courses/demo/files/sounds/mentor.svg",
      "/api/v1/courses/demo/files/sounds/mentor.gif",
    ]);
  });
});
