import { describe, expect, it } from "vitest";
import { buildMediaCache, type MediaCache } from "../../apps/editor/src/model/media";
import { createStarterBundle, getEvents, putEvent } from "../../apps/editor/src/model/project";
import { summarize, validateBundle } from "../../apps/editor/src/model/validate";
import { issueText } from "../../apps/editor/src/i18n/editorStrings";
import type { EditorBundle, EventBlock, MediaIndex } from "../../apps/editor/src/model/types";

const mediaIndex: MediaIndex = {
  version: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  packs: [{ id: "town", name: "town", license: "CC0 1.0", source: "Kenney" }],
  assets: [{
    id: "house", kind: "tilesheet", path: "assets/town/house.png", mime: "image/png",
    sha256: "sha-house", pack: "town", license: "CC0 1.0", tags: [],
  }],
};
const media: MediaCache = buildMediaCache(mediaIndex);

function codes(bundle: EditorBundle, cache: MediaCache | null = media) {
  return validateBundle(bundle, cache).map((item) => item.code);
}

describe("editor validation", () => {
  it("accepts the starter bundle without errors", () => {
    expect(validateBundle(createStarterBundle()).filter((item) => item.severity === "error")).toEqual([]);
    expect(summarize([])).toEqual({ errors: 0, warnings: 0, infos: 0 });
  });

  it("flags broken start maps, blocked spawns and broken event references", () => {
    const bundle = createStarterBundle();
    const withoutStart: EditorBundle = { ...bundle, project: { ...bundle.project, start: { ...bundle.project.start, mapId: "missing-map" } } };
    expect(codes(withoutStart)).toContain("START_MAP_MISSING");

    const blocked: EditorBundle = { ...bundle, project: { ...bundle.project, start: { ...bundle.project.start, spawn: { x: 0, y: 0 } } } };
    expect(codes(blocked)).toContain("SPAWN_BLOCKED");

    const dangling: EditorBundle = {
      ...bundle,
      maps: { ...bundle.maps, "map-001": { ...bundle.maps["map-001"], objects: [{ id: "obj-x", eventId: "ghost", kind: "point", x: 2, y: 2 }] } },
    };
    expect(codes(dangling)).toContain("EVENT_REF_BROKEN");
  });

  it("reports broken tileset references and missing or unlicensed media", () => {
    const bundle = createStarterBundle();
    const badTile: EditorBundle = {
      ...bundle,
      maps: { ...bundle.maps, "map-001": { ...bundle.maps["map-001"], layers: bundle.maps["map-001"].layers.map((layer, index) => index === 0 ? { ...layer, data: [{ tilesetId: "ts-gone", tileKey: "1" }] } : layer) } },
    };
    expect(codes(badTile)).toContain("TILESET_REF_BROKEN");

    const withMedia: EditorBundle = {
      ...bundle,
      tilesets: { ...bundle.tilesets, "ts-town": { schemaVersion: 1, id: "ts-town", name: "town", tileWidth: 16, tileHeight: 16, imageMediaId: "house", tiles: [] } },
    };
    expect(codes(withMedia)).not.toContain("LICENSE_MISSING");
    expect(codes(withMedia)).not.toContain("MEDIA_NOT_FOUND");

    const unknownLicense = buildMediaCache({
      ...mediaIndex,
      assets: [{ ...mediaIndex.assets[0], license: "All Rights Reserved" }],
    });
    expect(codes(withMedia, unknownLicense)).toContain("LICENSE_UNKNOWN");

    const attribution = buildMediaCache({
      ...mediaIndex,
      assets: [{ ...mediaIndex.assets[0], license: "CC BY 4.0" }],
    });
    expect(codes(withMedia, attribution)).toContain("LICENSE_ATTRIBUTION");

    const missing: EditorBundle = {
      ...bundle,
      tilesets: { ...bundle.tilesets, "ts-town": { schemaVersion: 1, id: "ts-town", name: "town", tileWidth: 16, tileHeight: 16, imageMediaId: "not-in-index", tiles: [] } },
    };
    expect(codes(missing)).toContain("MEDIA_NOT_FOUND");
    expect(codes(missing, null)).toContain("MEDIA_INDEX_UNAVAILABLE");
  });

  it("reports invalid event blocks and broken map/challenge references", () => {
    const bundle = createStarterBundle();
    const guide = getEvents(bundle).find((event) => event.id === "event-guide")!;
    const dialog = guide.blocks[0] as Extract<EventBlock, { type: "dialog" }>;
    const broken = putEvent(bundle, { ...guide, blocks: [{ ...dialog, text: "" }] });
    expect(codes(broken)).toContain("EVENT_BLOCK_INVALID");

    const wrongMap = putEvent(bundle, { ...guide, blocks: [{ ...guide.blocks[0], type: "changeMap", mapId: "nowhere", spawn: { x: 1, y: 1 } } as never] });
    expect(codes(wrongMap)).toContain("MAP_REF_BROKEN");
    const challenge = putEvent(bundle, { ...guide, blocks: [{ ...guide.blocks[0], type: "challenge", challengeId: "ch-1" } as never] });
    const challengeSummary = summarize(validateBundle(challenge, media));
    expect(challengeSummary.warnings).toBeGreaterThan(0);
  });

  it("localises the documented issue codes with a safe fallback", () => {
    expect(issueText("SPAWN_BLOCKED", "zh", "fallback")).toContain("出生点");
    expect(issueText("SPAWN_BLOCKED", "en", "fallback")).toMatch(/spawn/i);
    expect(issueText("UNKNOWN_CODE", "zh", "fallback")).toBe("fallback");
  });
});
