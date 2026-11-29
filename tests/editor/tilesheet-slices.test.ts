import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildMediaCache } from "../../apps/editor/src/model/media";
import { preferredSliceImage } from "../../apps/editor/src/model/media";
import {
  firstSliceOfSheet, makeTilesetFromSlices, makeTilesetsFromMedia, probeSheetGrid, sheetSlices, synthesizedSlices,
  tilesetIdForSheet,
} from "../../apps/editor/src/model/tile-slices";
import type { MediaAsset, MediaIndex } from "../../apps/editor/src/model/types";

const index = JSON.parse(readFileSync(resolve(process.cwd(), "assets/media-index.json"), "utf8")) as MediaIndex;
const cache = buildMediaCache(index);
const byId = (id: string) => {
  const asset = cache.byId.get(id);
  expect(asset, id).toBeDefined();
  return asset!;
};
const slicesOf = (sheet: MediaAsset) => sheetSlices(cache, sheet.path);

const expectedSheets = [
  ["kenney/tiny-town/tilemap", 203, 186, 132, 16, 16],
  ["kenney/minimap-pack/style-a-tilemap", 44, 44, 25, 8, 8],
  ["kenney/ui-pack-pixel-adventure/large-tiles-thick-outline-tilemap", 428, 230, 91, 32, 32],
  ["kenney/ui-pack-pixel-adventure/large-tiles-thin-outline-tilemap", 428, 230, 91, 32, 32],
  ["kenney/ui-pack-pixel-adventure/small-tiles-thick-outline-tilemap", 390, 118, 161, 16, 16],
] as const;

describe("tilesheet 在编辑器里就是真实切片集合", () => {
  it.each(expectedSheets)("%s 的切片数量与单元格尺寸正确", (id, sheetWidth, sheetHeight, count, tileWidth, tileHeight) => {
    const sheet = byId(id);
    expect([sheet.kind, sheet.width, sheet.height]).toEqual(["tilesheet", sheetWidth, sheetHeight]);
    const slices = slicesOf(sheet);
    expect(slices).toHaveLength(count);
    for (const slice of slices) {
      expect(slice.kind).toBe("tile");
      expect(slice.atlas?.sheet).toBe(sheet.path);
      expect([slice.atlas?.w, slice.atlas?.h]).toEqual([tileWidth, tileHeight]);
      expect([slice.width, slice.height]).toEqual([tileWidth, tileHeight]);
      expect(slice.atlas!.x + tileWidth).toBeLessThanOrEqual(sheetWidth);
      expect(slice.atlas!.y + tileHeight).toBeLessThanOrEqual(sheetHeight);
      expect(slice.atlas!.w === sheetWidth || slice.atlas!.h === sheetHeight).toBe(false);
    }
    const tileset = makeTilesetFromSlices({
      id: tilesetIdForSheet(sheet.path), name: sheet.id, slices: slices.map((slice) => ({
        tileKey: slice.id, x: slice.atlas!.x, y: slice.atlas!.y, w: slice.atlas!.w, h: slice.atlas!.h,
      })), imageMediaId: sheet.id,
    });
    expect(tileset.tiles).toHaveLength(count);
    expect([tileset.tileWidth, tileset.tileHeight]).toEqual([tileWidth, tileHeight]);
    expect(new Set(tileset.tiles.map((tile) => tile.tileKey)).size).toBe(count);
  });

  it("向导按 sheet 分组 tileset，不混不同格子尺寸", () => {
    const pack = (id: string) => {
      const found = cache.packs.get(id);
      expect(found, id).toBeDefined();
      return found!;
    };
    const town = makeTilesetsFromMedia(pack("kenney-tiny-town"), index, 256);
    expect(town).toHaveLength(1);
    expect(town[0].tiles).toHaveLength(132);
    expect([town[0].tileWidth, town[0].tileHeight]).toEqual([16, 16]);
    expect(town[0].imageMediaId).toBe("kenney/tiny-town/tilemap");

    const minimap = makeTilesetsFromMedia(pack("kenney-minimap-pack"), index, 256);
    expect(minimap).toHaveLength(6);
    for (const tileset of minimap) {
      expect(tileset.tiles).toHaveLength(25);
      expect([tileset.tileWidth, tileset.tileHeight]).toEqual([8, 8]);
    }

    const ui = makeTilesetsFromMedia(pack("kenney-ui-pack-pixel-adventure"), index, 256);
    expect(ui.map((tileset) => tileset.tiles.length).sort((a, b) => a - b)).toEqual([91, 91, 161, 161]);
    expect([...new Set(ui.map((tileset) => `${tileset.tileWidth}x${tileset.tileHeight}`))].sort()).toEqual(["16x16", "32x32"]);
    expect(ui.every((tileset) => tileset.tiles.every((tile) => tile.tileKey !== tileset.imageMediaId))).toBe(true);
  });

  it("无切片 sheet 用真实网格自动切分，不退化成整表一块", () => {
    const sheet = byId("kenney/tiny-town/tilemap");
    const grid = probeSheetGrid(sheet);
    expect(grid).toMatchObject({ tileWidth: 16, tileHeight: 16, columns: 12, rows: 11 });
    const slices = synthesizedSlices(sheet, grid!);
    expect(slices).toHaveLength(132);
    expect(slices[0]).toMatchObject({ x: 0, y: 0, w: 16, h: 16 });
    expect(slices.every((slice) => slice.w !== sheet.width && slice.h !== sheet.height)).toBe(true);
    const tileset = makeTilesetFromSlices({ id: "ts-auto", name: "auto", slices });
    expect(tileset.tiles).toHaveLength(132);
    expect([tileset.tileWidth, tileset.tileHeight]).toEqual([16, 16]);
    expect(probeSheetGrid({ ...sheet, width: 13, height: 13 })).toBeNull();
  });

  it("图块集卡预览首块切片，调色板每个切片都走独立 PNG 而非背景裁切", () => {
    const sheet = byId("kenney/tiny-town/tilemap");
    const first = firstSliceOfSheet(cache, sheet.path);
    expect(first, "first slice of sheet").toBeDefined();
    expect(first!.id).toBe("kenney/tiny-town/tile-0000");
    expect(first!.atlas).toMatchObject({ x: 0, y: 0, w: 16, h: 16 });
    const preview = preferredSliceImage(first!, cache, "/editor/");
    expect(preview).toBe("/editor/kenney/tiny-town/tiles/tile-0000.png");
    expect(preview).not.toContain("tilesheets/");

    const mini = byId("kenney/minimap-pack/style-a-tilemap");
    expect(preferredSliceImage(firstSliceOfSheet(cache, mini.path)!, cache, "/editor/")).toMatch(/\/tiles\//);

    // AssetPanel renders <img> whenever preferredSliceImage returns a URL, so no
    // background-image is computed for any indexed slice in the palette.
    for (const slice of slicesOf(sheet)) {
      const src = preferredSliceImage(slice, cache, "/editor/");
      expect(src, slice.id).toMatch(/^\/editor\/kenney\/tiny-town\/tiles\//);
      expect(src).not.toContain("tilesheets/");
    }
  });

  it("makeTilesetFromSlices 只保留同一种真实尺寸", () => {
    const mixed = [
      { tileKey: "small", x: 0, y: 0, w: 8, h: 8 },
      { tileKey: "big-1", x: 0, y: 0, w: 32, h: 32 },
      { tileKey: "big-2", x: 32, y: 0, w: 32, h: 32 },
    ];
    const tileset = makeTilesetFromSlices({ id: "ts-mixed", name: "mixed", slices: mixed });
    expect([tileset.tileWidth, tileset.tileHeight]).toEqual([32, 32]);
    expect(tileset.tiles.map((tile) => tile.tileKey)).toEqual(["big-1", "big-2"]);
    expect(() => makeTilesetFromSlices({ id: "ts-empty", name: "empty", slices: [] })).toThrow(/no slices/);
  });
});
