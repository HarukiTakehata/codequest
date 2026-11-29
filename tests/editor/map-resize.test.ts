import { describe, expect, it } from "vitest";
import { paintCells, resizeImpact, resizeMap, updateMapSize } from "../../apps/editor/src/model/map-ops";
import { drawableTile, normalizeBundle, safeTiles } from "../../apps/editor/src/model/normalize";
import { createStarterBundle, exportTiledJson, makeMap, parseTiledJson } from "../../apps/editor/src/model/project";
import {
  PLACEHOLDER_TILESET_ID, type Cell, type EditorMap, type EditorTileset,
} from "../../apps/editor/src/model/types";

const tile: Cell = { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "1" };

function dirtyMap(): EditorMap {
  const map = makeMap("dirty", "dirty", 3, 2);
  // Old/imported projects often carry shorter or sparse layer arrays.
  map.layers[0].data = [tile, null];
  map.layers[1].data = [1, undefined, 0] as unknown as Cell[];
  return map;
}

function healthy(data: readonly Cell[]): boolean {
  return data.every((cell) => cell === null || cell === 0 || cell === 1
    || (typeof cell === "object" && typeof cell.tilesetId === "string" && typeof cell.tileKey === "string"));
}

describe("v1 editor map resize against dirty layer data", () => {
  it("enlarging a short tiles layer produces no undefined or sparse cells", () => {
    const resized = resizeMap(dirtyMap(), 5, 4);
    expect(resized.layers[0].data).toHaveLength(20);
    expect(healthy(resized.layers[0].data)).toBe(true);
    expect(resized.layers[0].data[0]).toEqual(tile);
    expect(resized.layers[0].data[2]).toBeNull();
  });

  it("shrinking a collision layer with undefined entries fills every cell with 0/1", () => {
    const resized = resizeMap(dirtyMap(), 2, 1);
    expect(resized.layers[1].data).toHaveLength(2);
    expect(resized.layers[1].data.every((cell) => cell === 0 || cell === 1)).toBe(true);
  });

  it("an Inspector draft with already-updated dimensions keeps painted cells in place", () => {
    // Inspector submits { ...map, width, height }; App.setMap must resize from
    // the current map (old stride), not from the new dimensions on the draft.
    const original = paintCells(makeMap("original", "original", 3, 2), "ground", [{ x: 2, y: 1 }], tile);
    const grown = updateMapSize(original, { ...original, name: "grown", width: 5, height: 4 });
    expect(grown.name).toBe("grown");
    expect(grown.layers[0].data[1 * 5 + 2]).toEqual(tile);
    expect(healthy(grown.layers[0].data)).toBe(true);
    const shrunk = updateMapSize(grown, { ...grown, width: 3, height: 2 });
    expect(shrunk.layers[0].data[1 * 3 + 2]).toEqual(tile);
    expect(shrunk.layers[0].data).toHaveLength(6);
  });

  it("normalizeBundle pads/truncates loaded drafts before any resize", () => {
    const bundle = createStarterBundle();
    const dirty = dirtyMap();
    const loaded = normalizeBundle({ ...bundle, maps: { ...bundle.maps, dirty } });
    expect(loaded.maps.dirty.layers[0].data).toHaveLength(6);
    expect(loaded.maps.dirty.layers[1].data).toEqual([1, 0, 0, 0, 0, 0]);
    const resized = resizeMap(loaded.maps.dirty, 4, 3);
    expect(resized.layers.map((layer) => layer.data)).toHaveLength(2);
    for (const layer of resized.layers) expect(healthy(layer.data)).toBe(true);
  });

  it("resizing after importing an old short JSON export yields dense layers", () => {
    const bundle = createStarterBundle();
    const map = bundle.maps[bundle.project.start.mapId];
    const json = exportTiledJson(bundle, map.id) as unknown as { layers: Array<{ data: number[] }> };
    json.layers.filter((layer) => Array.isArray(layer.data)).forEach((layer) => { layer.data = layer.data.slice(0, 7); });
    const imported = normalizeBundle(parseTiledJson(JSON.stringify(json), bundle).bundle);
    const resized = resizeMap(imported.maps[map.id], 22, 17);
    for (const layer of resized.layers) {
      expect(layer.data).toHaveLength(22 * 17);
      expect(healthy(layer.data)).toBe(true);
    }
  });

  it("property: resize preserves cell coordinates and round-trips", () => {
    for (let i = 0; i < 20; i += 1) {
      const map = makeMap(`m${i}`, "m", 8, 6);
      const keys = Array.from({ length: 48 }, (_, k) => ({ tilesetId: PLACEHOLDER_TILESET_ID, tileKey: String((k % 4) + 1) }));
      map.layers[0].data = keys as Cell[];
      map.layers[1].data = keys.map((_, k) => (k % 2 === 0 ? 1 : 0)) as Cell[];
      const snap = (m: EditorMap) => m.layers.map((l) => ({ id: l.id, data: [...l.data], w: m.width, h: m.height }));
      const check = (src: EditorMap, next: EditorMap, label: string) => {
        const before = snap(src);
        for (const b of before) {
          const l = next.layers.find((x) => x.id === b.id)!;
          for (let y = 0; y < Math.min(b.h, next.height); y += 1) {
            for (let x = 0; x < Math.min(b.w, next.width); x += 1) {
              expect(l.data[y * next.width + x], `${label} ${b.id} ${x},${y}`).toEqual(b.data[y * b.w + x]);
            }
          }
        }
      };
      const grown = resizeMap(map, 12, 9); check(map, grown, "grow");
      const shrunk = resizeMap(grown, 5, 4); check(grown, shrunk, "shrink");
      const wOnly = resizeMap(shrunk, 10, 4); check(shrunk, wOnly, "width");
      const hOnly = resizeMap(wOnly, 10, 7); check(wOnly, hOnly, "height");
      const back = resizeMap(grown, 8, 6);
      expect(back.layers[0].data).toEqual(map.layers[0].data);
      expect(back.layers[1].data).toEqual(map.layers[1].data);
    }
  });

  it("canvas draw and tile inspector lookups tolerate undefined and malformed entries", () => {
    expect(drawableTile(undefined)).toBeNull();
    expect(drawableTile(null)).toBeNull();
    expect(drawableTile(0)).toBeNull();
    expect(drawableTile(1)).toBeNull();
    expect(drawableTile({ tilesetId: "ts", tileKey: undefined })).toBeNull();
    expect(drawableTile(tile)).toEqual(tile);
    const tileset = {
      schemaVersion: 1, id: "ts", name: "ts", tileWidth: 16, tileHeight: 16,
      tiles: [undefined, { tileKey: "ok", x: 0, y: 0, collision: false }],
    } as unknown as EditorTileset;
    expect(safeTiles(tileset).find((item) => item.tileKey === "ok")?.tileKey).toBe("ok");
  });
});

describe("resizeImpact previews what a shrink would delete", () => {
  it("reports no loss for the same size or a larger target", () => {
    const map = makeMap("impact", "impact", 3, 2);
    map.layers[0].data[1 * 3 + 2] = tile;
    for (const [width, height] of [[3, 2], [4, 3], [3, 3]] as const) {
      const result = resizeImpact(map, width, height);
      expect(result.total).toBe(0);
      expect(result.samples).toEqual([]);
      expect(result.spawn).toBe(false);
    }
  });

  it("counts drawable tiles per layer and ignores 0/1/null markers", () => {
    const map = makeMap("tiles", "tiles", 3, 2);
    map.layers[0].data[1 * 3 + 2] = tile;
    map.layers[0].data[0] = 1;
    map.layers[0].data[1] = 0;
    const result = resizeImpact(map, 2, 1);
    expect(result.tiles).toBe(1);
    expect(result.collisions).toBe(0);
    expect(result.total).toBe(1);
    expect(result.samples).toEqual([{ kind: "tile", x: 2, y: 1 }]);
  });

  it("counts collision cells only on collision layers", () => {
    const map = makeMap("collision", "collision", 3, 2);
    map.layers[1].data[1 * 3 + 2] = 1;
    const result = resizeImpact(map, 2, 2);
    expect(result.collisions).toBe(1);
    expect(result.tiles).toBe(0);
    expect(result.total).toBe(1);
    expect(result.samples).toEqual([{ kind: "collision", x: 2, y: 1 }]);
  });

  it("counts dropped objects separately from clipped zones", () => {
    const map = makeMap("objects", "objects", 4, 4);
    map.objects = [
      { id: "point", eventId: "event-a", kind: "point", x: 3, y: 1 },
      { id: "gone-zone", eventId: "event-b", kind: "zone", x: 3, y: 3, width: 2, height: 2 },
      { id: "clipped-zone", eventId: "event-c", kind: "zone", x: 1, y: 1, width: 3, height: 3 },
    ];
    const result = resizeImpact(map, 3, 3);
    expect(result.objects).toBe(2);
    expect(result.zones).toBe(1);
    expect(result.total).toBe(3);
    expect(result.samples.some((item) => item.kind === "zone")).toBe(true);
    const resized = resizeMap(map, 3, 3);
    expect(resized.objects.find((item) => item.id === "clipped-zone")).toMatchObject({ width: 2, height: 2 });
  });

  it("flags an out-of-bounds spawn and caps the coordinate samples", () => {
    const map = makeMap("spawn", "spawn", 4, 4);
    for (let y = 0; y < 4; y += 1) map.layers[0].data[y * 4 + 3] = tile;
    const outside = resizeImpact(map, 2, 2, { x: 3, y: 4 });
    expect(outside.spawn).toBe(true);
    expect(outside.total).toBe(5);
    expect(outside.samples).toHaveLength(4);
    expect(outside.samples.some((item) => item.kind === "spawn")).toBe(true);
    const inside = resizeImpact(map, 2, 2, { x: 1, y: 1 });
    expect(inside.spawn).toBe(false);
    expect(inside.total).toBe(4);
  });

  it("leaves invalid dimensions to resizeMap's validation", () => {
    const map = makeMap("invalid", "invalid", 3, 2);
    map.layers[0].data[5] = tile;
    expect(resizeImpact(map, 0, 2).total).toBe(0);
    expect(resizeImpact(map, 2, Number.NaN).total).toBe(0);
    expect(() => resizeMap(map, 0, 2)).toThrow("invalid map dimensions");
  });
});
