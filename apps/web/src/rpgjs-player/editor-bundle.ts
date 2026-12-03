import type { EventJson } from "@codequest/event-runtime";
import { parseCourseContent } from "./content";
import { PLACEHOLDER_TILESET_ID, PLACEHOLDER_TILE_STYLES } from "./placeholders";
import type {
  RpgjsPlayerCourse, PlayerCell, PlayerLayer, PlayerMap, PlayerObject, PlayerTile, PlayerTileset,
} from "./types";

/**
 * The editor's local draft shape. Kept structural on purpose: apps/web must not
 * import apps/editor source, but the iframe still receives the same draft the
 * teacher is editing.
 */
export interface EditorPreviewBundle {
  project: {
    id: string;
    slug: string;
    title: string;
    summary?: string;
    start: { mapId: string; spawn: { x: number; y: number }; spawnDirection: "up" | "down" | "left" | "right" };
    maps: Array<{ id: string; name: string; entrances?: Array<{ name: string; x: number; y: number }> }>;
    variables?: Array<{ key: string; default: string | number | boolean | null; description?: string }>;
  };
  maps: Record<string, {
    id: string;
    name: string;
    width: number;
    height: number;
    tileWidth: number;
    tileHeight: number;
    layers: Array<{
      id: string;
      name: string;
      kind: "tiles" | "collision";
      visible: boolean;
      opacity: number;
      data: unknown[];
    }>;
    objects: Array<{
      id: string;
      eventId: string;
      kind: "point" | "zone";
      x: number;
      y: number;
      width?: number;
      height?: number;
    }>;
  }>;
  tilesets: Record<string, {
    id: string;
    name: string;
    tileWidth: number;
    tileHeight: number;
    columns?: number;
    rows?: number;
    margin?: number;
    spacing?: number;
    imageMediaId?: string;
    tiles: Array<{ tileKey: string; x: number; y: number; collision: boolean }>;
  }>;
  files: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function tileRef(value: unknown): PlayerCell {
  if (value === 0 || value === 1 || value === null) return value;
  if (!isRecord(value) || typeof value.tilesetId !== "string" || typeof value.tileKey !== "string") return null;
  return { tilesetId: value.tilesetId, tileKey: value.tileKey };
}

function playerTileset(source: EditorPreviewBundle["tilesets"][string], media: Record<string, string>): PlayerTileset {
  const tiles: PlayerTile[] = source.tiles.map((tile) => ({
    key: tile.tileKey,
    x: tile.x,
    y: tile.y,
    width: source.tileWidth,
    height: source.tileHeight,
    ...(tile.collision ? { collision: true } : {}),
    ...(source.id === PLACEHOLDER_TILESET_ID ? PLACEHOLDER_TILE_STYLES[tile.tileKey] ?? {} : {}),
  }));
  return {
    id: source.id,
    name: source.name,
    tileWidth: source.tileWidth,
    tileHeight: source.tileHeight,
    columns: source.columns ?? Math.max(1, ...source.tiles.map((tile) => Math.floor(tile.x / source.tileWidth) + 1)),
    ...(source.rows === undefined ? {} : { rows: source.rows }),
    ...(source.margin === undefined ? {} : { margin: source.margin }),
    ...(source.spacing === undefined ? {} : { spacing: source.spacing }),
    ...(source.imageMediaId && media[source.imageMediaId] ? { image: media[source.imageMediaId] } : {}),
    tiles,
  };
}

function playerMap(source: EditorPreviewBundle["maps"][string], entrances?: PlayerMap["entrances"]): PlayerMap {
  const layers: PlayerLayer[] = source.layers.map((layer) => ({
    id: layer.id,
    name: layer.name,
    kind: layer.kind,
    visible: layer.visible,
    opacity: layer.opacity,
    data: layer.kind === "collision"
      ? layer.data.map((cell) => (cell === 1 || cell === true ? 1 : 0))
      : layer.data.map(tileRef),
  }));
  const objects: PlayerObject[] = source.objects.map((object) => ({
    id: object.id,
    eventId: object.eventId,
    kind: object.kind,
    x: object.x,
    y: object.y,
    ...(object.width === undefined ? {} : { width: object.width }),
    ...(object.height === undefined ? {} : { height: object.height }),
  }));
  return {
    id: source.id,
    name: source.name,
    width: source.width,
    height: source.height,
    tileWidth: source.tileWidth,
    tileHeight: source.tileHeight,
    layers,
    objects,
    ...(entrances ? { entrances } : {}),
  };
}

function parseEvents(files: Record<string, string>): EventJson[] {
  const events: EventJson[] = [];
  for (const [path, text] of Object.entries(files)) {
    if (!path.startsWith("events/") || !path.endsWith(".json")) continue;
    try {
      const value: unknown = JSON.parse(text);
      if (isRecord(value) && typeof value.id === "string" && isRecord(value.trigger) && Array.isArray(value.blocks)) {
        events.push(value as unknown as EventJson);
      }
    } catch {
      // A half-edited event must not break the whole playable preview.
    }
  }
  return events;
}

/** Convert the editor draft to the normalized player model used by every surface. */
export function fromEditorBundle(bundle: EditorPreviewBundle, media: Record<string, string> = {}): RpgjsPlayerCourse {
  const maps: Record<string, PlayerMap> = {};
  for (const [id, map] of Object.entries(bundle.maps)) {
    const meta = bundle.project.maps.find((item) => item.id === id);
    maps[id] = playerMap(map, meta?.entrances);
  }
  const tilesets: Record<string, PlayerTileset> = {};
  for (const [id, tileset] of Object.entries(bundle.tilesets)) tilesets[id] = playerTileset(tileset, media);
  const content = parseCourseContent(bundle.files);
  const course: RpgjsPlayerCourse = {
    project: {
      id: bundle.project.id,
      slug: bundle.project.slug,
      title: bundle.project.title,
      ...(bundle.project.summary === undefined ? {} : { summary: bundle.project.summary }),
      start: bundle.project.start,
      ...(bundle.project.variables ? { variables: bundle.project.variables } : {}),
    },
    maps,
    tilesets,
    events: parseEvents(bundle.files),
    challenges: content.challenges,
    judges: content.judges,
  };
  if (!course.maps[course.project.start.mapId]) throw new Error(`入口地图不存在：${course.project.start.mapId}`);
  return course;
}
