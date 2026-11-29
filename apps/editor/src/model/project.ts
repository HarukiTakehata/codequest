import {
  deserializeEditorMap, PLACEHOLDER_TILES, serializeEditorMap,
  type EditorMap as LegacyMap, type MapEvent as LegacyEvent,
} from "../map-model";
import {
  isId, PLACEHOLDER_TILESET_ID,
  type Cell, type EditorBundle, type EditorMap, type EditorTileset, type EventFile,
  type LicenseEntry, type MapLayer, type MapMeta, type MediaAsset, type MediaIndex,
  type MediaPack, type ProjectJson, type TileRef, type TilesetMeta,
} from "./types";
import { normalizeMap } from "./normalize";
import { makeTilesetsFromMedia } from "./tile-slices";

export { makeTilesetFromMedia } from "./tile-slices";

export interface CourseInfo {
  title: string;
  summary: string;
  slug: string;
  langs: string[];
  difficulty: ProjectJson["difficulty"];
}
export type CourseTemplate = "blank" | "town" | "challenge";
export interface ImportResult { bundle: EditorBundle; unmappedLayers: string[] }

const NOW = () => new Date().toISOString();

export function slugify(title: string): string {
  const ascii = title.normalize("NFKD").toLowerCase().replace(/[^\x20-\x7e]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return ascii || "course";
}

export function uniqueId(prefix: string, used: Iterable<string>): string {
  const ids = new Set(used);
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function emptyLayer(id: string, name: string, kind: MapLayer["kind"], length: number, cell: Cell = null): MapLayer {
  return { id, name, kind, visible: true, opacity: 1, data: Array<Cell>(length).fill(cell) };
}

export function makeMap(id: string, name: string, width: number, height: number, template: CourseTemplate = "blank"): EditorMap {
  if (!isId(id)) throw new Error(`invalid map id: ${id}`);
  const length = width * height;
  const layers: MapLayer[] = [emptyLayer("ground", "ground", "tiles", length), emptyLayer("collision", "collision", "collision", length, 0)];
  const map: EditorMap = { schemaVersion: 1, id, name, width, height, tileWidth: 32, tileHeight: 32, layers, objects: [] };
  if (template === "blank") return map;
  const ground = layers[0].data;
  const collision = layers[1].data;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      ground[y * width + x] = edge ? { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "3" } : { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "1" };
      collision[y * width + x] = edge ? 1 : 0;
    }
  }
  if (template === "town") {
    for (let x = 2; x < Math.min(width - 2, 18); x += 1) ground[7 * width + x] = { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: "4" };
  }
  return map;
}

export function placeholderTileset(): EditorTileset {
  return {
    schemaVersion: 1,
    id: PLACEHOLDER_TILESET_ID,
    name: "内置占位图块",
    tileWidth: 32,
    tileHeight: 32,
    tiles: PLACEHOLDER_TILES.map((tile, index) => ({ tileKey: String(tile.gid), x: index * 32, y: 0, collision: false })),
  };
}

export function makeEvent(id: string, name: string, type: "dialog" | "challenge" = "dialog"): EventFile {
  const blocks: EventFile["blocks"] = type === "dialog"
    ? [{ id: `b-${id}-1`, type: "dialog", speaker: name, text: "你好，旅行者。" }]
    : [{ id: `b-${id}-1`, type: "challenge", challengeId: "ch-first" }];
  return { schemaVersion: 1, id, name, trigger: { on: "action" }, mode: "shared", blocks };
}

export function projectFromWizard(info: CourseInfo, template: CourseTemplate, packs: MediaPack[], index: MediaIndex | null, now = NOW()): EditorBundle {
  const id = isId(info.slug) ? info.slug : slugify(info.title);
  const mapId = "map-001";
  const map = makeMap(mapId, template === "blank" ? "新地图" : template === "town" ? "小镇" : "挑战关", 20, 15, template);
  const tilesets: EditorTileset[] = [placeholderTileset()];
  const licenses: LicenseEntry[] = [];
  for (const pack of packs) {
    if (index) tilesets.push(...makeTilesetsFromMedia(pack, index));
    licenses.push({
      schemaVersion: 1,
      id: `lic-${pack.id}`,
      pack: pack.id,
      license: pack.license,
      author: pack.source,
      source: pack.homepage ?? pack.source,
      evidence: `assets/media-index.json#packs/${pack.id}`,
      registeredAt: now,
    });
  }
  const npc = makeEvent("event-guide", "向导", "dialog");
  const gate = makeEvent("event-challenge", "挑战门", "challenge");
  map.objects = [
    { id: "obj-guide", eventId: npc.id, kind: "point", x: 3, y: 7 },
    { id: "obj-challenge", eventId: gate.id, kind: "point", x: 17, y: 7 },
  ];
  const files: Record<string, string> = {
    "events/event-guide.json": JSON.stringify(npc, null, 2),
    "events/event-challenge.json": JSON.stringify(gate, null, 2),
  };
  for (const license of licenses) files[`licenses/${license.id}.json`] = JSON.stringify(license, null, 2);
  const project: ProjectJson = {
    editorSchema: 1,
    id,
    slug: info.slug || id,
    title: info.title,
    summary: info.summary,
    langs: info.langs.length ? info.langs : ["zh-CN", "en"],
    difficulty: info.difficulty,
    version: "0.1.0",
    engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
    start: { mapId, spawn: { x: 3, y: 4 }, spawnDirection: "down" },
    maps: [{ id: mapId, name: map.name, file: `maps/${mapId}.tmx`, width: map.width, height: map.height }],
    tilesets: tilesets.map((tileset): TilesetMeta => ({
      id: tileset.id, name: tileset.name, file: `tilesets/${tileset.id}.tsx`,
      tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight, imageMediaId: tileset.imageMediaId,
    })),
    variables: [{ key: "quest.tower", default: 0, description: "课程进度" }],
    quests: [{ id: "quest-first", name: "第一步", steps: ["完成挑战"] }],
    createdAt: now,
    updatedAt: now,
  };
  return { project, maps: { [mapId]: map }, tilesets: Object.fromEntries(tilesets.map((tile) => [tile.id, tile])), files };
}

/** Default local course: keeps the previous starter map shape for existing browser drafts. */
export function createStarterBundle(): EditorBundle {
  return projectFromWizard(
    { title: "太炎塔", summary: "通过对话与代码挑战修复太炎塔", slug: "taiyan-tower", langs: ["zh-CN", "en"], difficulty: "beginner" },
    "town", [], null,
  );
}

export function getEvents(bundle: EditorBundle): EventFile[] {
  return Object.entries(bundle.files)
    .filter(([path]) => path.startsWith("events/") && path.endsWith(".json"))
    .map(([path, text]) => {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object") throw new Error(`invalid event file: ${path}`);
      return parsed as EventFile;
    });
}

export function putEvent(bundle: EditorBundle, event: EventFile): EditorBundle {
  return { ...bundle, files: { ...bundle.files, [`events/${event.id}.json`]: JSON.stringify(event, null, 2) } };
}

export function removeEventFile(bundle: EditorBundle, eventId: string): EditorBundle {
  const files = { ...bundle.files };
  delete files[`events/${eventId}.json`];
  return { ...bundle, files };
}

export function getLicenses(bundle: EditorBundle): LicenseEntry[] {
  return Object.entries(bundle.files)
    .filter(([path]) => path.startsWith("licenses/") && path.endsWith(".json"))
    .map(([, text]) => JSON.parse(text) as LicenseEntry);
}

export function addMap(bundle: EditorBundle, id: string, name: string, width = 20, height = 15): EditorBundle {
  if (bundle.maps[id]) throw new Error(`map already exists: ${id}`);
  const map = makeMap(id, name, width, height);
  const meta: MapMeta = { id, name, file: `maps/${id}.tmx`, width, height };
  return {
    ...bundle,
    project: {
      ...bundle.project,
      maps: [...bundle.project.maps, meta],
      start: bundle.project.start.mapId ? bundle.project.start : { mapId: id, spawn: { x: 1, y: 1 }, spawnDirection: "down" },
      updatedAt: NOW(),
    },
    maps: { ...bundle.maps, [id]: map },
  };
}

export function removeMap(bundle: EditorBundle, id: string): EditorBundle {
  if (bundle.project.start.mapId === id) throw new Error("cannot delete the start map");
  const maps = { ...bundle.maps };
  delete maps[id];
  const objects = new Set(Object.values(maps).flatMap((map) => map.objects.map((object) => object.eventId)));
  const files = Object.fromEntries(Object.entries(bundle.files).filter(([path]) => {
    if (!path.startsWith("events/") || !path.endsWith(".json")) return true;
    const eventId = path.slice("events/".length, -".json".length);
    return objects.has(eventId);
  }));
  return {
    ...bundle,
    project: { ...bundle.project, maps: bundle.project.maps.filter((meta) => meta.id !== id), updatedAt: NOW() },
    maps,
    files,
  };
}

/** Migrate the M6d single-map localStorage draft into the v1 multi-map bundle. */
export function migrateLegacyMap(text: string): EditorBundle {
  const legacy: LegacyMap = deserializeEditorMap(text);
  const map = makeMap(legacy.mapId, legacy.mapId, legacy.width, legacy.height);
  map.tileWidth = legacy.tilewidth;
  map.tileHeight = legacy.tileheight;
  const ground = map.layers.find((layer) => layer.id === "ground")!;
  const collision = map.layers.find((layer) => layer.id === "collision")!;
  ground.data = legacy.tiles.map((gid): Cell => gid > 0 ? { tilesetId: PLACEHOLDER_TILESET_ID, tileKey: String(gid) } : null);
  collision.data = legacy.collision.map((value): Cell => value === 1 ? 1 : 0);
  const files: Record<string, string> = {};
  map.objects = legacy.events.map((event: LegacyEvent, index) => {
    const eventFile = makeEvent(event.id, event.name, index === 1 ? "challenge" : "dialog");
    files[`events/${event.id}.json`] = JSON.stringify(eventFile, null, 2);
    return { id: `obj-${index + 1}`, eventId: event.id, kind: "point", x: event.x, y: event.y } as const;
  });
  const ts = placeholderTileset();
  const now = NOW();
  return {
    project: {
      editorSchema: 1,
      id: legacy.mapId,
      slug: legacy.mapId,
      title: legacy.mapId,
      summary: "",
      langs: ["zh-CN", "en"],
      difficulty: "beginner",
      version: "0.1.0",
      engine: { rpgjs: "5.x", tiledmap: "5.0.3" },
      start: { mapId: legacy.mapId, spawn: { x: 1, y: 1 }, spawnDirection: "down" },
      maps: [{ id: legacy.mapId, name: legacy.mapId, file: `maps/${legacy.mapId}.tmx`, width: legacy.width, height: legacy.height }],
      tilesets: [{ id: ts.id, name: ts.name, file: `tilesets/${ts.id}.tsx`, tileWidth: ts.tileWidth, tileHeight: ts.tileHeight }],
      createdAt: now,
      updatedAt: now,
    },
    maps: { [legacy.mapId]: normalizeMap(map) },
    tilesets: { [ts.id]: ts },
    files,
  };
}

/** Legacy M6d map view used by the old JSON import/export flow. */
export function toLegacyMap(bundle: EditorBundle, mapId: string): LegacyMap {
  const map = bundle.maps[mapId];
  if (!map) throw new Error(`map not found: ${mapId}`);
  const ground = map.layers.find((layer) => layer.id === "ground") ?? map.layers[0];
  const collision = map.layers.find((layer) => layer.kind === "collision");
  const tiles = ground.data.map((cell) => cell && typeof cell === "object" && cell.tilesetId === PLACEHOLDER_TILESET_ID ? Number(cell.tileKey) || 1 : 1);
  const events = map.objects.map((object, index) => {
    const event = getEvents(bundle).find((item) => item.id === object.eventId);
    return { id: object.eventId, name: event?.name ?? object.eventId, x: object.x, y: object.y, index };
  }).map(({ id, name, x, y }) => ({ id, name, x, y }));
  return deserializeEditorMap(serializeEditorMap({
    schemaVersion: 1,
    mapId: map.id,
    width: map.width,
    height: map.height,
    tilewidth: map.tileWidth,
    tileheight: map.tileHeight,
    tiles,
    collision: collision?.data.map((cell) => cell === 1 ? 1 : 0) ?? Array(map.width * map.height).fill(0),
    events,
  }));
}

function properties(pairs: Array<{ name: string; value: unknown }>) {
  return pairs.map(({ name, value }) => ({ name, type: typeof value === "number" ? "int" : "string", value }));
}

function gidTables(bundle: EditorBundle, map: EditorMap) {
  const used = new Set<string>();
  for (const layer of map.layers) {
    for (const cell of layer.data) if (cell && typeof cell === "object") used.add(cell.tilesetId);
  }
  const tilesets = [...used].sort().map((id) => bundle.tilesets[id]).filter(Boolean);
  if (used.has(PLACEHOLDER_TILESET_ID) && !tilesets.some((tile) => tile.id === PLACEHOLDER_TILESET_ID)) {
    tilesets.unshift(placeholderTileset());
  }
  let firstGid = 1;
  const toGid = new Map<string, number>();
  const fromGid = new Map<number, TileRef>();
  const descriptors: Array<Record<string, unknown>> = [];
  for (const tileset of tilesets) {
    for (const tile of tileset.tiles) {
      const gid = firstGid++;
      toGid.set(`${tileset.id}:${tile.tileKey}`, gid);
      fromGid.set(gid, { tilesetId: tileset.id, tileKey: tile.tileKey });
    }
    descriptors.push({
      firstgid: toGid.get(`${tileset.id}:${tileset.tiles[0]?.tileKey}`) ?? 1,
      name: tileset.id,
      tilewidth: tileset.tileWidth,
      tileheight: tileset.tileHeight,
      tilecount: tileset.tiles.length,
      columns: Math.max(1, Math.ceil(Math.sqrt(tileset.tiles.length))),
      image: tileset.imageMediaId ?? "",
      properties: properties([{ name: "tilesetId", value: tileset.id }]),
      tiles: tileset.tiles.map((tile) => ({ id: tile.tileKey, properties: properties([{ name: "tileKey", value: tile.tileKey }, { name: "collision", value: String(tile.collision) }]) })),
    });
  }
  return { toGid, fromGid, descriptors };
}

/** Tiled-compatible JSON with stable GID allocation; the JSON is an exchange format, not the source of truth. */
export function exportTiledJson(bundle: EditorBundle, mapId: string): Record<string, unknown> {
  const map = bundle.maps[mapId];
  if (!map) throw new Error(`map not found: ${mapId}`);
  const { toGid, descriptors } = gidTables(bundle, map);
  const layers: Array<Record<string, unknown>> = map.layers.map((layer, index) => ({
    id: index + 1,
    name: layer.name,
    type: "tilelayer",
    width: map.width,
    height: map.height,
    x: 0, y: 0,
    opacity: layer.opacity,
    visible: layer.visible,
    data: layer.data.map((cell) => {
      if (cell && typeof cell === "object") return toGid.get(`${cell.tilesetId}:${cell.tileKey}`) ?? 0;
      return typeof cell === "number" ? cell : 0;
    }),
    properties: properties([{ name: "kind", value: layer.kind }]),
  }));
  const events = getEvents(bundle);
  layers.push({
    id: layers.length + 1,
    name: "events",
    type: "objectgroup",
    x: 0, y: 0, opacity: 1, visible: true,
    objects: map.objects.map((object, index) => ({
      id: index + 1,
      name: events.find((event) => event.id === object.eventId)?.name ?? object.eventId,
      type: object.kind,
      x: object.x * map.tileWidth,
      y: object.y * map.tileHeight,
      width: (object.width ?? 1) * map.tileWidth,
      height: (object.height ?? 1) * map.tileHeight,
      properties: properties([
        { name: "eventId", value: object.eventId },
        { name: "objectId", value: object.id },
        { name: "kind", value: object.kind },
      ]),
    })),
  });
  return {
    type: "map", version: "1.10", tiledversion: "1.11.0", orientation: "orthogonal", renderorder: "right-down",
    width: map.width, height: map.height, tilewidth: map.tileWidth, tileheight: map.tileHeight, infinite: false,
    properties: properties([{ name: "mapId", value: map.id }, { name: "name", value: map.name }]),
    tilesets: descriptors,
    layers,
  };
}

function property(properties: unknown, name: string): unknown {
  if (!Array.isArray(properties)) return undefined;
  const found = properties.find((entry) => entry && typeof entry === "object" && (entry as { name?: unknown }).name === name);
  return found && typeof found === "object" ? (found as { value?: unknown }).value : undefined;
}

export function parseTiledJson(text: string, base: EditorBundle): ImportResult {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not a Tiled JSON object");
  const json = value as Record<string, unknown>;
  if (json.type !== "map" || json.orientation !== "orthogonal") throw new Error("unsupported map type or orientation");
  const id = String(property(json.properties, "mapId") ?? "imported-map");
  if (!isId(id)) throw new Error("invalid map id");
  const width = Number(json.width);
  const height = Number(json.height);
  const tileWidth = Number(json.tilewidth) || 32;
  const tileHeight = Number(json.tileheight) || 32;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 200 || height > 200) throw new Error("invalid map dimensions");
  const map = makeMap(id, String(property(json.properties, "name") ?? id), width, height);
  map.tileWidth = tileWidth;
  map.tileHeight = tileHeight;
  map.layers = [];
  const tilesets: Record<string, EditorTileset> = { ...base.tilesets };
  const fromGid = new Map<number, TileRef>();
  for (const descriptor of Array.isArray(json.tilesets) ? json.tilesets : []) {
    if (!descriptor || typeof descriptor !== "object") continue;
    const entry = descriptor as Record<string, unknown>;
    const tilesetId = String(property(entry.properties, "tilesetId") ?? entry.name ?? "imported-tileset");
    const firstGid = Number(entry.firstgid) || 1;
    const tileWidthValue = Number(entry.tilewidth) || tileWidth;
    const tileHeightValue = Number(entry.tileheight) || tileHeight;
    const tiles: EditorTileset["tiles"] = [];
    for (const tile of Array.isArray(entry.tiles) ? entry.tiles : []) {
      if (!tile || typeof tile !== "object") continue;
      const tileKey = String(property((tile as Record<string, unknown>).properties, "tileKey") ?? (tile as { id?: unknown }).id ?? String(tiles.length));
      tiles.push({ tileKey, x: tiles.length * tileWidthValue, y: 0, collision: String(property((tile as Record<string, unknown>).properties, "collision")) === "true" });
    }
    tilesets[tilesetId] = {
      schemaVersion: 1,
      id: tilesetId,
      name: tilesetId,
      tileWidth: tileWidthValue,
      tileHeight: tileHeightValue,
      imageMediaId: typeof entry.image === "string" ? entry.image : undefined,
      tiles,
    };
    tiles.forEach((tile, index) => fromGid.set(firstGid + index, { tilesetId, tileKey: tile.tileKey }));
  }
  const unmappedLayers: string[] = [];
  let objectLayer: Record<string, unknown> | null = null;
  for (const raw of Array.isArray(json.layers) ? json.layers : []) {
    if (!raw || typeof raw !== "object") continue;
    const layer = raw as Record<string, unknown>;
    if (layer.type === "objectgroup") { objectLayer = layer; continue; }
    const name = String(layer.name ?? `layer-${map.layers.length + 1}`);
    const kind = property(layer.properties, "kind") === "collision" || name === "collision" ? "collision" : "tiles";
    if (kind === "tiles" && !["ground", "detail-1", "detail-2", "detail-3"].includes(name)) unmappedLayers.push(name);
    const data = Array.isArray(layer.data) ? layer.data : [];
    const cells: Cell[] = Array.from({ length: width * height }, (_, index): Cell => {
      const gid = Number(data[index]) || 0;
      if (kind === "collision") return gid === 1 ? 1 : 0;
      return fromGid.get(gid) ?? null;
    });
    map.layers.push({ id: name, name, kind, visible: layer.visible !== false, opacity: Number(layer.opacity ?? 1), data: cells });
  }
  if (!map.layers.some((layer) => layer.id === "ground")) map.layers.unshift({ id: "ground", name: "ground", kind: "tiles", visible: true, opacity: 1, data: Array<Cell>(width * height).fill(null) });
  if (!map.layers.some((layer) => layer.kind === "collision")) map.layers.push({ id: "collision", name: "collision", kind: "collision", visible: true, opacity: 1, data: Array<Cell>(width * height).fill(0) });
  const files = { ...base.files };
  if (objectLayer && Array.isArray(objectLayer.objects)) {
    map.objects = objectLayer.objects.flatMap((raw, index) => {
      if (!raw || typeof raw !== "object") return [];
      const object = raw as Record<string, unknown>;
      const eventId = String(property(object.properties, "eventId") ?? "");
      if (!isId(eventId)) return [];
      if (!files[`events/${eventId}.json`]) {
        const event = makeEvent(eventId, String(object.name ?? eventId));
        files[`events/${eventId}.json`] = JSON.stringify(event, null, 2);
      }
      return [{
        id: String(property(object.properties, "objectId") ?? `obj-${index + 1}`),
        eventId,
        kind: object.type === "zone" ? "zone" as const : "point" as const,
        x: Math.round(Number(object.x ?? 0) / tileWidth),
        y: Math.round(Number(object.y ?? 0) / tileHeight),
        width: Math.max(1, Math.round(Number(object.width ?? tileWidth) / tileWidth)),
        height: Math.max(1, Math.round(Number(object.height ?? tileHeight) / tileHeight)),
      }];
    });
  }
  const maps = { ...base.maps, [id]: map };
  const meta: MapMeta = { id, name: map.name, file: `maps/${id}.tmx`, width, height };
  const project: ProjectJson = {
    ...base.project,
    maps: base.project.maps.some((item) => item.id === id) ? base.project.maps.map((item) => item.id === id ? meta : item) : [...base.project.maps, meta],
    start: base.project.start.mapId === id ? base.project.start : base.project.maps.length === 0 ? { mapId: id, spawn: { x: 1, y: 1 }, spawnDirection: "down" } : base.project.start,
    updatedAt: NOW(),
  };
  return { bundle: { project, maps, tilesets, files }, unmappedLayers };
}

/** Deterministic fingerprint of the authored JSON (used by import round-trip tests). */
export function fingerprint(value: unknown): string {
  const canonical = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(canonical);
    if (input && typeof input === "object") {
      return Object.fromEntries(Object.keys(input as object).sort().map((key) => [key, canonical((input as Record<string, unknown>)[key])]));
    }
    return input;
  };
  const text = JSON.stringify(canonical(value));
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function assetMediaId(asset: MediaAsset | undefined): string | undefined {
  return asset?.atlas?.sheet ?? asset?.id;
}
