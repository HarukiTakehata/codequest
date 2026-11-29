import type { CourseDetailResponse } from "../api";
import { registerCourseMedia } from "./media";
import type { EditorBundle, EditorMap, EditorTileset, MapLayer, ProjectJson, TileRef } from "./types";

/** Rebuild the editor's structured bundle from the server's text-only course pack. */
export function bundleFromCourseDetail(detail: CourseDetailResponse): EditorBundle {
  const rawProject = detail.project ?? parseJson(detail.contentFiles["project.json"]);
  const project = normalizeProject(rawProject);
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(detail.contentFiles)) {
    if (path === "project.json" || path === "artifact.json" || path.startsWith("media/") || path.startsWith("sounds/") || path.startsWith("sealed/")) continue;
    files[path] = text;
  }

  const mediaByPath = new Map(detail.media.map((item) => [item.path, item.mediaId]));
  const tilesets: Record<string, EditorTileset> = {};
  for (const [path, text] of Object.entries(detail.contentFiles)) {
    const match = /^tilesets\/([^/]+)\.tsx$/.exec(path);
    if (!match) continue;
    const meta = project.tilesets.find((item) => item.id === match[1]);
    tilesets[match[1]] = parseTileset(text, match[1], meta, mediaByPath);
    delete files[path];
  }

  const firstGids = new Map<string, number>();
  let nextGid = 1;
  for (const meta of project.tilesets) {
    firstGids.set(meta.id, nextGid);
    nextGid += Math.max(1, tilesets[meta.id]?.tiles.length ?? 1);
  }
  const maps: Record<string, EditorMap> = {};
  for (const [path, text] of Object.entries(detail.contentFiles)) {
    const match = /^maps\/([^/]+)\.tmx$/.exec(path);
    if (!match) continue;
    const meta = project.maps.find((item) => item.id === match[1]);
    maps[match[1]] = parseMap(text, match[1], meta, firstGids, tilesets);
    delete files[path];
  }
  if (Object.keys(maps).length === 0) throw new Error("课程内容缺少地图文件，无法载入编辑器。");
  registerCourseMedia(detail.course.id, detail.media);
  return { project, maps, tilesets, files };
}

function parseJson(text: string | undefined): unknown {
  if (!text) return null;
  try { return JSON.parse(text) as unknown; }
  catch { return null; }
}

function normalizeProject(raw: unknown): ProjectJson {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("课程 project.json 无效。");
  const value = raw as Partial<ProjectJson>;
  if (value.editorSchema !== 1 || !Array.isArray(value.maps) || !value.start?.mapId || !value.id || !value.title) {
    throw new Error("课程 project.json 不符合 editorSchema v1。");
  }
  return value as ProjectJson;
}

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`))?.[1];
}

function stripXml(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function xmlProperties(text: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const match of text.matchAll(/<property\b([^>]*?)(?:\/>|>([\s\S]*?)<\/property>)/g)) {
    const name = attribute(match[1]!, "name");
    if (name) properties.set(stripXml(name), stripXml(attribute(match[1]!, "value") ?? match[2] ?? ""));
  }
  return properties;
}

function integerProperty(properties: Map<string, string>, name: string): number | undefined {
  const value = properties.get(name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

function parseTileset(
  text: string,
  id: string,
  meta: ProjectJson["tilesets"][number] | undefined,
  mediaByPath: Map<string, string>,
): EditorTileset {
  const tag = text.match(/<tileset\b[^>]*>/)?.[0] ?? "";
  const tileWidth = Number(attribute(tag, "tilewidth")) || meta?.tileWidth || 16;
  const tileHeight = Number(attribute(tag, "tileheight")) || meta?.tileHeight || 16;
  const columns = Number(attribute(tag, "columns")) || 1;
  const inner = text.match(/<tileset\b[^>]*>([\s\S]*?)<\/tileset>/)?.[1] ?? text;
  const firstTile = inner.search(/<tile\b/);
  const rootProperties = xmlProperties(firstTile < 0 ? inner : inner.slice(0, firstTile));
  const imageSource = text.match(/<image\b[^>]*source\s*=\s*["']([^"']+)["']/)?.[1];
  const normalizedSource = imageSource?.replace(/^\.\.\//, "");
  const sourceMediaId = normalizedSource
    ? mediaByPath.get(normalizedSource) ?? normalizedSource.replace(/^media\//, "").replace(/\.[^.]+$/, "")
    : undefined;
  const mediaId = rootProperties.get("imageMediaId") ?? sourceMediaId ?? meta?.imageMediaId;
  const tiles = [...inner.matchAll(/<tile\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tile>)/g)].map((match, index) => {
    const properties = xmlProperties(match[2] ?? "");
    // Legacy TSX has no CodeQuest properties; only that fallback uses the old
    // one-based local-id convention. Newly built TSX always supplies all three.
    const localId = Number(attribute(match[1]!, "id"));
    return {
      tileKey: properties.get("tileKey") ?? String((Number.isInteger(localId) ? localId : index) + 1),
      x: integerProperty(properties, "atlasX") ?? (index % columns) * tileWidth,
      y: integerProperty(properties, "atlasY") ?? Math.floor(index / columns) * tileHeight,
      collision: properties.get("collision") === "true",
    };
  });
  const rows = integerProperty(rootProperties, "rows") ?? Math.max(1, Math.ceil(tiles.length / columns));
  const margin = integerProperty(rootProperties, "margin") ?? (attribute(tag, "margin") === undefined ? undefined : Number(attribute(tag, "margin")));
  const spacing = integerProperty(rootProperties, "spacing") ?? (attribute(tag, "spacing") === undefined ? undefined : Number(attribute(tag, "spacing")));
  return {
    schemaVersion: 1,
    id,
    name: stripXml(attribute(tag, "name") ?? meta?.name ?? id),
    tileWidth,
    tileHeight,
    ...(mediaId ? { imageMediaId: mediaId } : {}),
    columns,
    rows,
    ...(margin === undefined ? {} : { margin }),
    ...(spacing === undefined ? {} : { spacing }),
    tiles,
  };
}

function cellFromGid(gid: number, firstGids: Map<string, number>, tilesets: Record<string, EditorTileset>): TileRef | null {
  if (!gid) return null;
  let found: TileRef | null = null;
  for (const [tilesetId, first] of firstGids) {
    const length = Math.max(1, tilesets[tilesetId]?.tiles.length ?? 1);
    if (gid >= first && gid < first + length) {
      const tile = tilesets[tilesetId]?.tiles[gid - first];
      if (tile) found = { tilesetId, tileKey: tile.tileKey };
      break;
    }
  }
  return found;
}

function parseMap(
  text: string,
  id: string,
  meta: ProjectJson["maps"][number] | undefined,
  firstGids: Map<string, number>,
  tilesets: Record<string, EditorTileset>,
): EditorMap {
  const tag = text.match(/<map\b[^>]*>/)?.[0] ?? "";
  const width = Number(attribute(tag, "width")) || meta?.width || 20;
  const height = Number(attribute(tag, "height")) || meta?.height || 15;
  const tileWidth = Number(attribute(tag, "tilewidth")) || 32;
  const tileHeight = Number(attribute(tag, "tileheight")) || 32;
  const layers: MapLayer[] = [];
  for (const match of text.matchAll(/<layer\b([^>]*)>\s*<data\b[^>]*>([\s\S]*?)<\/data>\s*<\/layer>/g)) {
    const layerTag = `<layer${match[1]}>`;
    const name = stripXml(attribute(layerTag, "name") ?? attribute(layerTag, "id") ?? `layer-${layers.length + 1}`);
    const kind = /collision/i.test(name) ? "collision" : "tiles";
    const csv = match[2].split(",").map((value) => Number(value.trim()));
    const data = Array.from({ length: width * height }, (_, index): MapLayer["data"][number] => {
      const value = csv[index] ?? 0;
      return kind === "collision" ? (value === 1 ? 1 : 0) : cellFromGid(value, firstGids, tilesets);
    });
    layers.push({ id: name, name, kind, visible: attribute(layerTag, "visible") !== "0", opacity: Number(attribute(layerTag, "opacity") ?? 1), data });
  }
  if (!layers.some((layer) => layer.kind === "tiles" && layer.id === "ground")) {
    layers.unshift({ id: "ground", name: "ground", kind: "tiles", visible: true, opacity: 1, data: Array(width * height).fill(null) });
  }
  if (!layers.some((layer) => layer.kind === "collision")) {
    layers.push({ id: "collision", name: "collision", kind: "collision", visible: true, opacity: 1, data: Array(width * height).fill(0) });
  }

  const eventsSection = /<objectgroup\b[^>]*name\s*=\s*["']events["'][^>]*>([\s\S]*?)<\/objectgroup>/.exec(text)?.[1] ?? "";
  const objects = [...eventsSection.matchAll(/<object\b([^>]*)>/g)].map((match, index) => {
    const objectTag = `<object${match[1]}>`;
    const eventId = stripXml(attribute(objectTag, "eventId") ?? attribute(objectTag, "name") ?? `event-${index + 1}`);
    const isZone = attribute(objectTag, "width") !== undefined && attribute(objectTag, "height") !== undefined;
    return {
      id: `obj-${index + 1}`,
      eventId,
      kind: isZone ? "zone" as const : "point" as const,
      x: Math.round(Number(attribute(objectTag, "x") ?? 0) / tileWidth),
      y: Math.round(Number(attribute(objectTag, "y") ?? 0) / tileHeight),
      ...(isZone ? {
        width: Math.max(1, Math.round(Number(attribute(objectTag, "width")) / tileWidth)),
        height: Math.max(1, Math.round(Number(attribute(objectTag, "height")) / tileHeight)),
      } : {}),
    };
  });
  return {
    schemaVersion: 1,
    id,
    name: stripXml(meta?.name ?? id),
    width,
    height,
    tileWidth,
    tileHeight,
    layers,
    objects,
  };
}
