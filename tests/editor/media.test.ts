import { describe, expect, it } from "vitest";
import {
  applyPatches, commitHistory, emptyHistory, invertPatches,
} from "../../apps/editor/src/model/history";
import {
  atlasThumbStyle, buildMediaCache, isImageAsset, isSheetAsset, licenseProblem, licenseProblemDetail, licenseRegistration,
  mediaUrl, parseMediaIndex, preferredSliceImage, referencedMediaIds, sliceAssets, unsafeAssetPath,
} from "../../apps/editor/src/model/media";
import { createStarterBundle, getEvents, putEvent } from "../../apps/editor/src/model/project";
import type { LicenseEntry, MediaAsset, MediaIndex } from "../../apps/editor/src/model/types";

function asset(id: string, pack: string, kind: MediaAsset["kind"], tags: string[] = []): MediaAsset {
  return {
    id, kind, path: `assets/${pack}/${id}.png`, mime: "image/png", sha256: `sha-${id}`, pack, license: "CC0 1.0", tags,
  };
}

const index: MediaIndex = {
  version: 1,
  generatedAt: "2026-01-01T00:00:00.000Z",
  packs: [
    { id: "town", name: "小镇图块", license: "CC0 1.0", source: "Kenney" },
    { id: "ui", name: "界面素材", license: "CC BY 4.0", source: "Example" },
  ],
  assets: [
    asset("grass-1", "town", "tile", ["terrain", "grass"]),
    asset("grass-2", "town", "tile", ["terrain"]),
    asset("house", "town", "tilesheet", ["building"]),
    asset("button", "ui", "ui", ["button"]),
    asset("click", "ui", "audio", ["sfx"]),
  ],
};

function withLicense(bundle: ReturnType<typeof createStarterBundle>, entry: Partial<LicenseEntry>) {
  const record: LicenseEntry = {
    schemaVersion: 1, id: `lic-${entry.pack ?? "town"}`, license: entry.license ?? "CC0 1.0",
    author: entry.author ?? "Kenney", source: entry.source ?? "https://example.com", registeredAt: "2026-01-01T00:00:00.000Z",
    ...entry,
  };
  return { ...bundle, files: { ...bundle.files, [`licenses/${record.id}.json`]: JSON.stringify(record) } };
}

describe("editor media index", () => {
  it("parses the once-fetched index and slices visible assets by pack and kind", () => {
    expect(parseMediaIndex(JSON.stringify(index))).toEqual(index);
    expect(() => parseMediaIndex('{"version":2}')).toThrow(/unsupported/);
    const cache = buildMediaCache(index);
    expect(cache.packs.size).toBe(2);
    expect(cache.byId.get("grass-1")?.tags).toContain("grass");

    const first = sliceAssets(cache, { packId: "town", kind: "tile", limit: 1 });
    expect(first.total).toBe(2);
    expect(first.items.map((item) => item.id)).toEqual(["grass-1"]);
    expect(sliceAssets(cache, { packId: "town", kind: "tile", offset: 1, limit: 1 }).items.map((item) => item.id)).toEqual(["grass-2"]);
    expect(sliceAssets(cache, { packId: "town", kind: "tilesheet" }).items.map((item) => item.id)).toEqual(["house"]);
    expect(sliceAssets(cache, { query: "SFX" }).items.map((item) => item.id)).toEqual(["click"]);
    expect(sliceAssets(cache, { query: "小镇", packId: "town" }).total).toBe(3);
    expect(sliceAssets(cache, { limit: 48 }).total).toBe(5);
  });

  it("allows CC0/public-domain assets without an existing license file", () => {
    const bundle = createStarterBundle();
    const town = asset("grass-1", "town", "tile");
    expect(licenseProblem(town, bundle)).toBeNull();
    expect(licenseProblem({ ...town, license: "Public Domain" }, bundle)).toBeNull();
    expect(licenseProblem({ ...town, license: "" }, bundle)).toBe("unknown");
    expect(licenseProblem({ ...town, license: "All Rights Reserved" }, bundle)).toBe("unknown");
  });

  it("blocks only attribution licenses with missing author/source and names what is missing", () => {
    const bundle = createStarterBundle();
    const by = { ...asset("button", "ui", "ui"), license: "CC BY 4.0" };
    expect(licenseProblemDetail(by, bundle)).toEqual({ code: "attribution", missing: ["author", "source"] });
    expect(licenseProblem(by, withLicense(bundle, { pack: "ui", author: "" }))).toBe("attribution");
    expect(licenseProblem(by, withLicense(bundle, { pack: "ui", source: "" }))).toBe("attribution");
    expect(licenseProblem(by, withLicense(bundle, { pack: "ui", license: "CC BY 4.0" }))).toBeNull();
  });

  it("registers pack metadata on first use without overwriting, and undo/redo rolls it back", () => {
    const bundle = createStarterBundle();
    const cache = buildMediaCache(index);
    const town = cache.byId.get("grass-1")!;
    const registration = licenseRegistration(town, bundle, cache.packs.get("town"), "2026-01-01T00:00:00.000Z");
    expect(registration).not.toBeNull();
    expect(registration!.path).toBe("licenses/lic-town.json");
    expect(registration!.entry).toMatchObject({ license: "CC0 1.0", author: "Kenney", pack: "town" });
    const applied = applyPatches(bundle, [registration!.patch]);
    expect(applied.files["licenses/lic-town.json"]).toContain("Kenney");
    expect(licenseRegistration(town, applied, cache.packs.get("town"))).toBeNull();

    const history = commitHistory(emptyHistory(), "register", [registration!.patch]);
    const undone = applyPatches(applied, invertPatches(history.past[0].patches));
    expect(undone.files["licenses/lic-town.json"]).toBeUndefined();
    const redone = applyPatches(undone, history.past[0].patches);
    expect(redone.files["licenses/lic-town.json"]).toContain("Kenney");
  });

  it("resolves standalone and embedded media URLs", () => {
    expect(mediaUrl("assets/town/grass-1.png", "https://example.com/editor/")).toBe("https://example.com/editor/town/grass-1.png");
    expect(mediaUrl("assets/kenney/casino-audio/audio/card-fan-1.ogg", "https://example.com/editor/")).toBe("https://example.com/editor/kenney/casino-audio/audio/card-fan-1.ogg");
    expect(mediaUrl("assets/media-index.json", "http://localhost:5175/")).toBe("http://localhost:5175/media-index.json");
  });

  it("keeps relative URLs relative without an invented localhost fallback", () => {
    expect(mediaUrl("assets/town/grass-1.png", "/editor/")).toBe("/editor/town/grass-1.png");
    expect(mediaUrl("assets/town/grass-1.png", "editor/")).toBe("editor/town/grass-1.png");
    expect(mediaUrl("assets/town/grass-1.png", "index.html")).toBe("town/grass-1.png");
    expect(mediaUrl("assets/town/grass-1.png", "")).toBe("town/grass-1.png");
    expect(mediaUrl("assets/town/grass-1.png", "https://example.com/editor/index.html")).toBe("https://example.com/editor/town/grass-1.png");
    expect(mediaUrl("https://cdn.example.com/a.png", "/editor/")).toBe("https://cdn.example.com/a.png");
    expect(mediaUrl("assets/town/grass-1.png", "/editor/")).not.toContain("localhost");
  });

  it("rejects unsafe asset paths and resolves safe ones against the editor base", () => {
    expect(unsafeAssetPath("../secret.png")).toBe(true);
    expect(unsafeAssetPath("/etc/passwd")).toBe(true);
    expect(unsafeAssetPath("assets\\tiles\\a.png")).toBe(true);
    expect(unsafeAssetPath("assets/Café.png")).toBe(true);
    expect(unsafeAssetPath("assets/tiles/a-1.png")).toBe(false);
    expect(mediaUrl("assets/town/grass-1.png", "https://example.com/editor/")).toBe("https://example.com/editor/town/grass-1.png");
  });

  it("collects tileset and audio references for validation", () => {
    let bundle = createStarterBundle();
    const guide = getEvents(bundle).find((event) => event.id === "event-guide")!;
    bundle = putEvent(bundle, { ...guide, blocks: [{ ...guide.blocks[0], type: "sfx", mediaId: "click", volume: 0.8 } as never] });
    bundle = {
      ...bundle,
      tilesets: {
        ...bundle.tilesets,
        "ts-town": { schemaVersion: 1, id: "ts-town", name: "town", tileWidth: 16, tileHeight: 16, imageMediaId: "house", tiles: [] },
      },
    };
    expect(referencedMediaIds(bundle)).toEqual([
      { id: "house", path: "tilesets/ts-town.tsx → imageMediaId" },
      { id: "click", path: "events/event-guide.json → blocks[0].mediaId" },
    ]);
  });

  it("shows thumbnails for all image kinds and clips atlas slices with background CSS", () => {
    const sheet: MediaAsset = {
      id: "sheet", kind: "tilesheet", path: "assets/town/tilesheet.png", mime: "image/png",
      sha256: "sha-sheet", pack: "town", license: "CC0 1.0", tags: [], width: 128, height: 128,
    };
    const withSheet: MediaIndex = { ...index, assets: [...index.assets, sheet] };
    const cache = buildMediaCache(withSheet);
    const tile = asset("grass-1", "town", "tile");
    expect(isImageAsset(tile)).toBe(true);
    expect(isImageAsset({ ...tile, kind: "ui" })).toBe(true);
    expect(isImageAsset({ ...tile, kind: "tilesheet" })).toBe(true);
    expect(isImageAsset({ ...tile, kind: "audio", mime: "audio/ogg" })).toBe(false);
    expect(atlasThumbStyle(tile, cache, "http://localhost:5175/")).toBeNull();

    const sliced: MediaAsset = {
      ...tile, atlas: { sheet: "assets/town/tilesheet.png", x: 16, y: 32, w: 16, h: 16 },
    };
    const style = atlasThumbStyle(sliced, cache, "http://localhost:5175/", 42);
    expect(style).toMatchObject({
      backgroundImage: 'url("http://localhost:5175/town/tilesheet.png")',
      backgroundSize: "336px 336px",
      backgroundPosition: "-42px -84px",
      backgroundRepeat: "no-repeat",
    });
    const embedded = atlasThumbStyle(sliced, cache, "https://example.com/editor/", 42);
    expect(embedded!.backgroundImage).toContain("/editor/town/tilesheet.png");
  });

  it("scales atlas clipping against the exact container size for 8/16/32px slices", () => {
    const sheet: MediaAsset = {
      id: "sheet", kind: "tilesheet", path: "assets/town/tilesheet.png", mime: "image/png",
      sha256: "sha-sheet", pack: "town", license: "CC0 1.0", tags: [], width: 128, height: 128,
    };
    const cache = buildMediaCache({ ...index, assets: [...index.assets, sheet] });
    expect(isSheetAsset(sheet, cache)).toBe(true);
    expect(isSheetAsset(asset("grass-1", "town", "tile"), cache)).toBe(false);
    for (const cell of [8, 16, 32]) {
      const sliced: MediaAsset = {
        ...asset(`tile-${cell}`, "town", "tile"),
        atlas: { sheet: sheet.path, x: cell * 2, y: cell * 3, w: cell, h: cell },
      };
      for (const box of [36, 42]) {
        const style = atlasThumbStyle(sliced, cache, "https://example.com/editor/", box, box)!;
        const scaled = 128 * box / cell;
        expect(style.backgroundSize).toBe(`${scaled}px ${scaled}px`);
        expect(style.backgroundPosition).toBe(`${-2 * box}px ${-3 * box}px`);
      }
    }
    const sliced16: MediaAsset = {
      ...asset("tile-16", "town", "tile"),
      atlas: { sheet: sheet.path, x: 32, y: 48, w: 16, h: 16 },
    };
    expect(atlasThumbStyle(sliced16, cache, "https://example.com/editor/", 48, 36)).toMatchObject({
      backgroundSize: "384px 288px",
      backgroundPosition: "-96px -108px",
    });
  });

  it("prefers the standalone PNG for indexed slices; only synthesized slices use atlas clipping", () => {
    const sheet: MediaAsset = {
      id: "sheet", kind: "tilesheet", path: "assets/town/tilesheet.png", mime: "image/png",
      sha256: "sha-sheet", pack: "town", license: "CC0 1.0", tags: [], width: 128, height: 128,
    };
    const slice: MediaAsset = {
      ...asset("tile-16", "town", "tile"), path: "assets/town/tiles/tile-16.png",
      atlas: { sheet: sheet.path, x: 32, y: 48, w: 16, h: 16 },
    };
    const cache = buildMediaCache({ ...index, assets: [...index.assets, sheet, slice] });
    const base = "https://example.com/editor/";

    // The slice still carries atlas metadata, but preview code must never use it.
    expect(slice.atlas).toBeTruthy();
    expect(preferredSliceImage(slice, cache, base)).toBe("https://example.com/editor/town/tiles/tile-16.png");
    expect(preferredSliceImage(slice, cache, "/editor/")).toBe("/editor/town/tiles/tile-16.png");

    // The sheet itself and a synthesized `#N` slice have no own PNG.
    expect(preferredSliceImage(sheet, cache, base)).toBeNull();
    const synthesized: MediaAsset = { ...sheet, atlas: { sheet: sheet.path, x: 32, y: 48, w: 16, h: 16 } };
    expect(preferredSliceImage(synthesized, cache, base)).toBeNull();
    expect(atlasThumbStyle(synthesized, cache, base, 36, 36)).toMatchObject({
      backgroundImage: 'url("https://example.com/editor/town/tilesheet.png")',
      backgroundSize: "288px 288px",
      backgroundPosition: "-72px -108px",
    });
    expect(preferredSliceImage(asset("click", "ui", "audio", []), cache, base)).toBeNull();
  });
});
