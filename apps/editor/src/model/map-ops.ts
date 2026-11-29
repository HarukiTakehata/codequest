import { lineCells, rectangleCells } from "../map-model";
import { drawableTile, normalizeLayerData, safeTiles } from "./normalize";
import type { Cell, EditorBundle, EditorMap, MapLayer, MapObject, TileRef } from "./types";
import { MAX_MAP_DIMENSION, isTileRef } from "./types";

export { lineCells, rectangleCells };

export function findLayer(map: EditorMap, id: string): MapLayer | undefined {
  return map.layers.find((layer) => layer.id === id);
}

export function collisionLayer(map: EditorMap): MapLayer | undefined {
  return map.layers.find((layer) => layer.kind === "collision");
}

export function visualLayers(map: EditorMap): MapLayer[] {
  return map.layers.filter((layer) => layer.kind === "tiles");
}

export function inBounds(map: EditorMap, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
}

export function paintCells(map: EditorMap, layerId: string, cells: readonly { x: number; y: number }[], value: Cell): EditorMap {
  const layer = findLayer(map, layerId);
  if (!layer) return map;
  const data = [...layer.data];
  let changed = false;
  for (const cell of cells) {
    if (!inBounds(map, cell.x, cell.y)) continue;
    const index = cell.y * map.width + cell.x;
    if (JSON.stringify(data[index]) !== JSON.stringify(value)) {
      data[index] = value;
      changed = true;
    }
  }
  return changed ? { ...map, layers: map.layers.map((item) => item.id === layerId ? { ...item, data } : item) } : map;
}

export function fillArea(map: EditorMap, layerId: string, start: { x: number; y: number }, value: Cell): EditorMap {
  const layer = findLayer(map, layerId);
  if (!layer || !inBounds(map, start.x, start.y)) return map;
  const index = (x: number, y: number) => y * map.width + x;
  const target = JSON.stringify(layer.data[index(start.x, start.y)]);
  const replacement = JSON.stringify(value);
  if (target === replacement) return map;
  const data = [...layer.data];
  const queue = [start];
  const seen = new Set<number>();
  const limit = 40_000;
  while (queue.length && seen.size < limit) {
    const point = queue.shift()!;
    if (!inBounds(map, point.x, point.y)) continue;
    const at = index(point.x, point.y);
    if (seen.has(at) || JSON.stringify(data[at]) !== target) continue;
    seen.add(at);
    data[at] = value;
    queue.push({ x: point.x + 1, y: point.y }, { x: point.x - 1, y: point.y }, { x: point.x, y: point.y + 1 }, { x: point.x, y: point.y - 1 });
  }
  return { ...map, layers: map.layers.map((item) => item.id === layerId ? { ...item, data } : item) };
}

export function rectangle(start: { x: number; y: number }, end: { x: number; y: number }) {
  return rectangleCells(start, end);
}

export function addLayer(map: EditorMap, id: string, name: string, kind: MapLayer["kind"], at = map.layers.length): EditorMap {
  if (findLayer(map, id)) throw new Error(`layer already exists: ${id}`);
  const layer: MapLayer = { id, name, kind, visible: true, opacity: 1, data: Array<Cell>(map.width * map.height).fill(kind === "collision" ? 0 : null) };
  const layers = [...map.layers];
  layers.splice(Math.max(0, Math.min(at, layers.length)), 0, layer);
  return { ...map, layers };
}

export function removeLayer(map: EditorMap, id: string): EditorMap {
  const layer = findLayer(map, id);
  if (!layer) return map;
  if (layer.id === "ground" || (layer.kind === "collision" && map.layers.filter((item) => item.kind === "collision").length === 1)) {
    throw new Error("required layer cannot be removed");
  }
  return { ...map, layers: map.layers.filter((item) => item.id !== id) };
}

export function renameLayer(map: EditorMap, id: string, name: string): EditorMap {
  return { ...map, layers: map.layers.map((layer) => layer.id === id ? { ...layer, name: name.trim() || layer.name } : layer) };
}

export function moveLayer(map: EditorMap, id: string, direction: -1 | 1): EditorMap {
  const index = map.layers.findIndex((layer) => layer.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= map.layers.length) return map;
  const layers = [...map.layers];
  [layers[index], layers[target]] = [layers[target], layers[index]];
  return { ...map, layers };
}

export function updateLayer(map: EditorMap, id: string, patch: Partial<Pick<MapLayer, "visible" | "opacity" | "name">>): EditorMap {
  return { ...map, layers: map.layers.map((layer) => layer.id === id ? { ...layer, ...patch } : layer) };
}

export function resizeMap(map: EditorMap, width: number, height: number): EditorMap {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_MAP_DIMENSION || height > MAX_MAP_DIMENSION) {
    throw new Error("invalid map dimensions");
  }
  const layers = map.layers.map((layer) => {
    // Source data may be short/sparse in imported or migrated projects: normalize
    // with the ORIGINAL dimensions before copying into the target array.
    const source = normalizeLayerData(layer, map.width, map.height);
    const data = Array<Cell>(width * height).fill(layer.kind === "collision" ? 0 : null);
    const copyWidth = Math.min(width, map.width);
    const copyHeight = Math.min(height, map.height);
    for (let y = 0; y < copyHeight; y += 1) {
      for (let x = 0; x < copyWidth; x += 1) data[y * width + x] = source[y * map.width + x];
    }
    return { ...layer, data };
  });
  const objects = map.objects.flatMap((object) => {
    if (object.x >= width || object.y >= height) return [];
    if (object.kind === "zone") {
      const zoneWidth = Math.max(1, Math.min(object.width ?? 1, width - object.x));
      const zoneHeight = Math.max(1, Math.min(object.height ?? 1, height - object.y));
      return [{ ...object, width: zoneWidth, height: zoneHeight }];
    }
    return [object];
  });
  return { ...map, width, height, layers, objects };
}

export interface ResizeImpactSample {
  kind: "tile" | "collision" | "object" | "zone" | "spawn";
  x: number;
  y: number;
}

export interface ResizeImpact {
  total: number;
  tiles: number;
  collisions: number;
  objects: number;
  zones: number;
  spawn: boolean;
  samples: ResizeImpactSample[];
}

const RESIZE_SAMPLE_LIMIT = 4;

/** Pure preview of what `resizeMap` would discard; spawn lives on the project, so pass it for the start map. */
export function resizeImpact(map: EditorMap, width: number, height: number, spawn?: { x: number; y: number }): ResizeImpact {
  const impact: ResizeImpact = { total: 0, tiles: 0, collisions: 0, objects: 0, zones: 0, spawn: false, samples: [] };
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > MAX_MAP_DIMENSION || height > MAX_MAP_DIMENSION
    || (width >= map.width && height >= map.height)) return impact;
  const samples: Record<ResizeImpactSample["kind"], ResizeImpactSample[]> = { tile: [], collision: [], object: [], zone: [], spawn: [] };
  const sample = (kind: ResizeImpactSample["kind"], x: number, y: number) => {
    if (samples[kind].length < RESIZE_SAMPLE_LIMIT) samples[kind].push({ kind, x, y });
  };
  for (const layer of map.layers) {
    // Same stride normalisation as resizeMap: imported drafts may have short arrays.
    const source = normalizeLayerData(layer, map.width, map.height);
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        if (x < width && y < height) continue;
        const cell = source[y * map.width + x];
        if (layer.kind === "collision" && cell === 1) {
          impact.collisions += 1;
          sample("collision", x, y);
        } else if (layer.kind !== "collision" && drawableTile(cell) !== null) {
          impact.tiles += 1;
          sample("tile", x, y);
        }
      }
    }
  }
  for (const object of map.objects) {
    if (object.x >= width || object.y >= height) {
      impact.objects += 1;
      sample("object", object.x, object.y);
    } else if (object.kind === "zone" && (object.x + Math.max(1, object.width ?? 1) > width
      || object.y + Math.max(1, object.height ?? 1) > height)) {
      impact.zones += 1;
      sample("zone", object.x, object.y);
    }
  }
  if (spawn && (spawn.x < 0 || spawn.y < 0 || spawn.x >= width || spawn.y >= height)) {
    impact.spawn = true;
    sample("spawn", spawn.x, spawn.y);
  }
  impact.total = impact.tiles + impact.collisions + impact.objects + impact.zones + Number(impact.spawn);
  for (const kind of ["spawn", "object", "zone", "tile", "collision"] as const) {
    impact.samples.push(...samples[kind]);
    if (impact.samples.length >= RESIZE_SAMPLE_LIMIT) break;
  }
  impact.samples.length = Math.min(impact.samples.length, RESIZE_SAMPLE_LIMIT);
  return impact;
}

/** Inspector submits the target dimensions on the draft; resize from the current map, not the draft. */
export function updateMapSize(current: EditorMap, draft: EditorMap): EditorMap {
  const resized = resizeMap(current, draft.width, draft.height);
  return draft.name === resized.name ? resized : { ...resized, name: draft.name || current.name };
}

export function addObject(map: EditorMap, object: MapObject): EditorMap {
  if (map.objects.some((item) => item.id === object.id)) throw new Error(`object already exists: ${object.id}`);
  if (!inBounds(map, object.x, object.y)) throw new Error("object out of bounds");
  return { ...map, objects: [...map.objects, object] };
}

export function updateObject(map: EditorMap, id: string, patch: Partial<MapObject>): EditorMap {
  return { ...map, objects: map.objects.map((item) => item.id === id ? { ...item, ...patch } : item) };
}

export function removeObject(map: EditorMap, id: string): EditorMap {
  return { ...map, objects: map.objects.filter((item) => item.id !== id) };
}

export function objectAt(map: EditorMap, x: number, y: number): MapObject | undefined {
  return [...map.objects].reverse().find((object) => x >= object.x && y >= object.y && x < object.x + (object.kind === "zone" ? (object.width ?? 1) : 1) && y < object.y + (object.kind === "zone" ? (object.height ?? 1) : 1));
}

export function tileCollision(bundle: EditorBundle, cell: Cell): boolean {
  if (!isTileRef(cell)) return false;
  const tileset = bundle.tilesets[cell.tilesetId];
  return safeTiles(tileset).some((tile) => tile.tileKey === cell.tileKey && tile.collision);
}

/** Final collision set = author collision layer OR tile collision custom property. */
export function isBlocked(bundle: EditorBundle, map: EditorMap, x: number, y: number): boolean {
  if (!inBounds(map, x, y)) return true;
  const index = y * map.width + x;
  const layer = collisionLayer(map);
  if (layer?.data[index] === 1) return true;
  return visualLayers(map).some((visual) => tileCollision(bundle, visual.data[index]));
}

export function blockedCells(bundle: EditorBundle, map: EditorMap): Array<{ x: number; y: number }> {
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) if (isBlocked(bundle, map, x, y)) cells.push({ x, y });
  }
  return cells;
}

export function setTileCollision(bundle: EditorBundle, ref: TileRef, collision: boolean): EditorBundle {
  const tileset = bundle.tilesets[ref.tilesetId];
  if (!tileset) return bundle;
  return {
    ...bundle,
    tilesets: {
      ...bundle.tilesets,
      [ref.tilesetId]: {
        ...tileset,
        tiles: safeTiles(tileset).map((tile) => tile.tileKey === ref.tileKey ? { ...tile, collision } : tile),
      },
    },
  };
}
