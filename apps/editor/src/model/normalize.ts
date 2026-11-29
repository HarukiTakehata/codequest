import {
  isTileRef,
  type Cell, type EditorBundle, type EditorMap, type EditorTileset, type MapLayer, type TileRef,
} from "./types";

/** Every layer array must have exactly width × height healthy cells before it reaches canvas/renderers. */
function fallback(kind: MapLayer["kind"]): Cell { return kind === "collision" ? 0 : null; }

export function normalizeCell(value: unknown, kind: MapLayer["kind"]): Cell {
  if (kind === "collision") return value === 1 ? 1 : 0;
  if (value === null || value === 0 || value === 1) return value;
  return isTileRef(value) ? value : null;
}

export function normalizeLayerData(layer: MapLayer, width: number, height: number): Cell[] {
  const size = width * height;
  const length = Number.isFinite(size) && size > 0 ? Math.floor(size) : 0;
  const source: readonly unknown[] = Array.isArray(layer.data) ? layer.data : [];
  const empty = fallback(layer.kind);
  const data = Array<Cell>(length);
  for (let index = 0; index < length; index += 1) data[index] = normalizeCell(source[index], layer.kind) ?? empty;
  return data;
}

export function normalizeMap(map: EditorMap): EditorMap {
  let changed = false;
  const layers = map.layers.map((layer) => {
    const data = normalizeLayerData(layer, map.width, map.height);
    const original: readonly unknown[] = Array.isArray(layer.data) ? layer.data : [];
    if (data.length === original.length && data.every((cell, index) => Object.is(cell, original[index]))) return layer;
    changed = true;
    return { ...layer, data };
  });
  return changed ? { ...map, layers } : map;
}

export function normalizeBundle(bundle: EditorBundle): EditorBundle {
  let changed = false;
  const maps: EditorBundle["maps"] = {};
  for (const [id, map] of Object.entries(bundle.maps)) {
    const next = normalizeMap(map);
    maps[id] = next;
    if (next !== map) changed = true;
  }
  return changed ? { ...bundle, maps } : bundle;
}

/** Tilesets loaded from old TSX/JSON can contain sparse or malformed entries. */
export function safeTiles(tileset: EditorTileset | undefined): EditorTileset["tiles"] {
  const tiles: readonly unknown[] = Array.isArray(tileset?.tiles) ? tileset.tiles : [];
  return tiles.filter((tile): tile is EditorTileset["tiles"][number] => Boolean(tile) && typeof (tile as { tileKey?: unknown }).tileKey === "string");
}

/** MapCanvas's draw path: only a real TileRef is drawable; null/0/1/undefined are skipped. */
export function drawableTile(cell: unknown): TileRef | null {
  return isTileRef(cell) ? cell : null;
}
