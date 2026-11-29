import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { paintCells } from "../../apps/editor/src/model/map-ops";
import { buildMediaCache } from "../../apps/editor/src/model/media";
import { exportTiledJson, projectFromWizard } from "../../apps/editor/src/model/project";
import { makeTilesetFromSlices, sheetSlices, tilesetIdForSheet } from "../../apps/editor/src/model/tile-slices";
import type { MediaIndex } from "../../apps/editor/src/model/types";
import { normalizeEditorBundle } from "../../src/lib/editor/bundle";
import { buildEditorBundle } from "../../src/lib/editor/build";

const index = JSON.parse(readFileSync(resolve(process.cwd(), "assets/media-index.json"), "utf8")) as MediaIndex;
const cache = buildMediaCache(index);
const sheet = cache.byId.get("kenney/tiny-town/tilemap")!;
const slices = sheetSlices(cache, sheet.path);
const tileset = makeTilesetFromSlices({
  id: tilesetIdForSheet(sheet.path),
  name: "Tiny Town · tilemap",
  slices: slices.map((slice) => ({
    tileKey: slice.id, x: slice.atlas!.x, y: slice.atlas!.y, w: slice.atlas!.w, h: slice.atlas!.h,
  })),
  imageMediaId: sheet.id,
});

function paintedBundle() {
  const base = projectFromWizard(
    { title: "Tilesheet GID", summary: "", slug: "tilesheet-gid", langs: ["zh-CN"], difficulty: "beginner" },
    "blank", [cache.packs.get(sheet.pack)!], index,
  );
  const id = base.project.start.mapId;
  const ref = { tilesetId: tileset.id, tileKey: slices[42].id };
  const painted = paintCells(base.maps[id], "ground", [{ x: 5, y: 5 }], ref);
  // Keep the fixture self-contained: drop the wizard's challenge event that references an absent challenge file.
  const map = { ...painted, objects: painted.objects.filter((object) => object.eventId !== "event-challenge") };
  const files = Object.fromEntries(Object.entries(base.files).filter(([path]) => path !== "events/event-challenge.json"));
  return {
    ...base,
    files,
    maps: { ...base.maps, [id]: map },
    tilesets: { [tileset.id]: tileset },
    project: {
      ...base.project,
      tilesets: [{
        id: tileset.id, name: tileset.name, file: `tilesets/${tileset.id}.tsx`,
        tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight, imageMediaId: sheet.id,
      }],
    },
    ref, mapId: id,
  };
}

describe("tilesheet 切片导出为真实单元格尺寸与稳定 GID", () => {
  it("导出的 GID 与 tileKey 一一对应，尺寸不是整表", () => {
    const bundle = paintedBundle();
    const { mapId, ref } = bundle;
    const json = exportTiledJson(bundle, mapId);
    const tilesets = json.tilesets as Array<Record<string, unknown>>;
    expect(tilesets).toHaveLength(1);
    expect([tilesets[0].tilewidth, tilesets[0].tileheight]).toEqual([16, 16]);
    expect(tilesets[0].tilecount).toBe(132);
    expect(tilesets[0].image).toBe(sheet.id);
    const gid = (json.layers as Array<{ data: number[] }>)[0].data[5 * 20 + 5];
    const firstgid = tilesets[0].firstgid as number;
    const target = (tilesets[0].tiles as Array<{ id: string; properties: Array<{ name: string; value: string }> }>)[gid - firstgid];
    expect(target.id).toBe(ref.tileKey);
    expect(target.properties.find((property) => property.name === "tileKey")?.value).toBe(ref.tileKey);
    const keys = (tilesets[0].tiles as Array<{ id: string }>).map((tile) => tile.id);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("发布生成的 TSX 使用 16×16 单元格并保留 tileKey/atlas 坐标", async () => {
    const bundle = paintedBundle();
    const catalog = new Map([[sheet.id, {
      mediaId: sheet.id, path: `assets/kenney/tiny-town/tilemap.png`, mime: "image/png",
      size: 1, sha256: sheet.sha256,
      license: {
        schemaVersion: 1 as const, id: "lic-tiny-town", asset: sheet.id,
        license: "CC0-1.0", author: "Kenney", source: "local:test", registeredAt: "2026-01-01T00:00:00.000Z",
      },
    }]]);
    const built = await buildEditorBundle(normalizeEditorBundle(bundle), catalog);
    expect(built.validation.ok).toBe(true);
    const tsx = built.generatedFiles[`tilesets/${tileset.id}.tsx`]!;
    expect(tsx).toContain('tilewidth="16" tileheight="16"');
    expect(tsx).not.toContain('tilewidth="203"');
    expect(tsx).not.toContain('tileheight="186"');
    expect(tsx).toContain(`name="tileKey" type="string" value="${slices[42].id}"`);
    expect(built.generatedFiles[`maps/${bundle.mapId}.tmx`]).toMatch(/<data encoding="csv">/);
  });
});
