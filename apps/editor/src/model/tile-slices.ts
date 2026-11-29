/** Pure tileset helpers: an atlas sheet is a set of indexed slices, never one giant tile. */
import type { MediaCache } from "./media";
import type { EditorTileset, MediaAsset, MediaIndex, MediaPack } from "./types";

export interface TileSlice { tileKey: string; x: number; y: number; w: number; h: number }
export interface SheetGrid {
  tileWidth: number; tileHeight: number; spacingX: number; spacingY: number; columns: number; rows: number;
}

export function isPaintableAsset(asset: MediaAsset): boolean {
  return asset.kind === "tile" || asset.kind === "tilesheet"
    || (asset.kind === "ui" && Boolean(assetAtlas(asset)));
}

export function assetAtlas(asset: MediaAsset): { sheet: string; x: number; y: number; w: number; h: number } | null {
  return "atlas" in asset ? asset.atlas ?? null : null;
}

export function sheetSlices(cache: MediaCache, sheetPath: string): MediaAsset[] {
  return [...(cache.bySheet.get(sheetPath) ?? [])].sort((left, right) => {
    const a = assetAtlas(left)!, b = assetAtlas(right)!;
    return a.y - b.y || a.x - b.x || left.id.localeCompare(right.id);
  });
}

/** First indexed slice (smallest atlas y, then x) for a tilesheet card preview. */
export function firstSliceOfSheet(cache: MediaCache, sheetPath: string): MediaAsset | null {
  return sheetSlices(cache, sheetPath)[0] ?? null;
}

/** Stable, schema-safe tileset id per sheet; avoids collisions between the six minimap sheets. */
export function tilesetIdForSheet(sheetPath: string): string {
  const base = sheetPath.replace(/^assets\//, "").replace(/\.[^.]+$/, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "sheet";
  let hash = 2166136261;
  for (const char of sheetPath) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return `ts-${base}-${(hash >>> 0).toString(16)}`;
}

export function tilesetIdForAsset(asset: MediaAsset): string {
  const atlas = assetAtlas(asset);
  return atlas?.sheet ? tilesetIdForSheet(atlas.sheet) : `ts-${asset.pack}`;
}

/**
 * Fallback for future sheets that have no indexed slices. Probe a spacing-aware
 * grid instead of falling back to one tile covering the entire sheet.
 */
export function probeSheetGrid(sheet: MediaAsset): SheetGrid | null {
  const width = sheet.width ?? 0;
  const height = sheet.height ?? 0;
  if (width < 8 || height < 8) return null;
  const sizes = [16, 32, 8, 24, 48, 64, 12, 20, 40, 96, 128];
  for (const spacing of [0, 1, 2, 3, 4]) {
    for (const size of sizes) {
      const columns = (width + spacing) / (size + spacing);
      const rows = (height + spacing) / (size + spacing);
      if (!Number.isInteger(columns) || !Number.isInteger(rows)) continue;
      if (columns < 1 || rows < 1 || columns * rows < 2 || columns * rows > 4096) continue;
      return { tileWidth: size, tileHeight: size, spacingX: spacing, spacingY: spacing, columns, rows };
    }
  }
  return null;
}

export function synthesizedSlices(sheet: MediaAsset, grid: SheetGrid): TileSlice[] {
  const slices: TileSlice[] = [];
  const keyBase = sheet.id.slice(0, 52);
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      slices.push({
        tileKey: `${keyBase}#${row * grid.columns + column}`,
        x: column * (grid.tileWidth + grid.spacingX),
        y: row * (grid.tileHeight + grid.spacingY),
        w: grid.tileWidth, h: grid.tileHeight,
      });
    }
  }
  return slices;
}

export function makeTilesetFromSlices(options: {
  id: string; name: string; slices: TileSlice[]; imageMediaId?: string; limit?: number;
}): EditorTileset {
  const { id, name, slices, imageMediaId, limit } = options;
  if (!slices.length) throw new Error(`tileset ${id} has no slices`);
  // Never mix 8/16/32px frames in one tileset: keep the largest uniform group.
  const groups = new Map<string, TileSlice[]>();
  for (const slice of slices) {
    const key = `${slice.w}x${slice.h}`;
    const group = groups.get(key) ?? [];
    group.push(slice);
    groups.set(key, group);
  }
  const chosen = [...groups.values()].sort((left, right) => right.length - left.length)[0];
  const picked = (limit === undefined ? chosen : chosen.slice(0, limit));
  const { w, h } = picked[0];
  return {
    schemaVersion: 1, id, name, tileWidth: w, tileHeight: h, imageMediaId,
    columns: Math.max(...picked.map((slice) => Math.floor(slice.x / w) + 1)),
    rows: Math.max(...picked.map((slice) => Math.floor(slice.y / h) + 1)),
    tiles: picked.map(({ tileKey, x, y }) => ({ tileKey, x, y, collision: false })),
  };
}

/** One tileset per sheet (plus one for atlas-less tiles), each with its own real cell size. */
export function makeTilesetsFromMedia(pack: MediaPack, index: MediaIndex, limit = 64): EditorTileset[] {
  const groups = new Map<string, { slices: TileSlice[]; imageMediaId?: string; sheetPath?: string }>();
  const sheets = new Map(index.assets.filter((asset) => asset.kind === "tilesheet").map((asset) => [asset.path, asset.id]));
  for (const asset of index.assets) {
    if (asset.pack !== pack.id || asset.kind === "tilesheet" || !isPaintableAsset(asset)) continue;
    const atlas = assetAtlas(asset);
    const sheetPath = atlas?.sheet;
    const key = sheetPath ? `sheet:${sheetPath}` : `standalone:${pack.id}`;
    const group = groups.get(key) ?? { slices: [], imageMediaId: sheetPath ? sheets.get(sheetPath) : asset.id, sheetPath };
    group.slices.push(atlas
      ? { tileKey: asset.id, x: atlas.x, y: atlas.y, w: atlas.w, h: atlas.h }
      : { tileKey: asset.id, x: 0, y: 0, w: asset.width ?? 16, h: asset.height ?? 16 });
    groups.set(key, group);
  }
  const result = [...groups.values()].map((group) => {
    const suffix = group.sheetPath?.split("/").at(-1)?.replace(/\.[^.]+$/, "");
    return makeTilesetFromSlices({
      id: group.sheetPath ? tilesetIdForSheet(group.sheetPath) : `ts-${pack.id}`,
      name: suffix && groups.size > 1 ? `${pack.name} · ${suffix}` : pack.name,
      slices: group.slices, imageMediaId: group.imageMediaId, limit,
    });
  });
  if (!result.length) throw new Error(`pack ${pack.id} has no tile assets`);
  // Keep wizard output deterministic: sheets first, standalone last.
  return result.sort((left, right) => left.id.localeCompare(right.id, "en"));
}

/** Backwards-compatible single-tileset entry point; cell size comes from the index, not a hard-coded grid. */
export function makeTilesetFromMedia(
  pack: MediaPack, index: MediaIndex, tileWidth = 16, tileHeight = 16, limit = 64,
): EditorTileset {
  void tileWidth; void tileHeight;
  return makeTilesetsFromMedia(pack, index, limit)[0];
}
