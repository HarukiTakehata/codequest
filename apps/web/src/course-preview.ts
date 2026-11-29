import type { CoursePack } from "./api";

export type PreviewErrorCode =
  | "LEGACY_FORMAT_REMOVED"
  | "PROJECT_MISSING"
  | "PROJECT_INVALID"
  | "START_MAP_MISSING"
  | "MAP_MISSING"
  | "MAP_INVALID"
  | "TILESET_MISSING"
  | "TILESET_IMAGE_MISSING"
  | "MEDIA_MISSING"
  | "MEDIA_INVALID"
  | "MEDIA_EXTERNAL_FORBIDDEN"
  | "SPAWN_BLOCKED";

export class CoursePreviewError extends Error {
  readonly code: PreviewErrorCode;
  readonly path?: string;

  constructor(code: PreviewErrorCode, message: string, path?: string) {
    super(message);
    this.name = "CoursePreviewError";
    this.code = code;
    this.path = path;
  }
}

interface ProjectMeta {
  id: string;
  slug: string;
  title: string;
  start: { mapId: string; spawn: { x: number; y: number }; spawnDirection: "up" | "down" | "left" | "right" };
  maps: Array<{ id: string; name: string; file: string; width: number; height: number }>;
  tilesets: Array<{ id: string; file: string; tileWidth: number; tileHeight: number }>;
}

export interface PreviewTileset {
  id: string;
  file: string;
  firstGid: number;
  tileCount: number;
  columns: number;
  tileWidth: number;
  tileHeight: number;
  margin: number;
  spacing: number;
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export interface PreviewLayer {
  name: string;
  visible: boolean;
  collision: boolean;
  cells: number[];
}

export interface CoursePreview {
  project: ProjectMeta;
  map: {
    id: string;
    name: string;
    file: string;
    width: number;
    height: number;
    tileWidth: number;
    tileHeight: number;
    pixelWidth: number;
    pixelHeight: number;
    layers: PreviewLayer[];
    tilesets: PreviewTileset[];
  };
  spawn: { x: number; y: number; direction: "up" | "down" | "left" | "right" };
}

interface MapReference { firstGid: number; source: string }
interface ParsedTmx {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  references: MapReference[];
  layers: PreviewLayer[];
}

interface ParsedTsx {
  tileWidth: number;
  tileHeight: number;
  tileCount: number;
  columns: number;
  margin: number;
  spacing: number;
  imageSource?: string;
  imageWidth?: number;
  imageHeight?: number;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", gif: "image/gif",
};
const SAFE_MAP_FILE = /^maps\/[a-z0-9][a-z0-9._-]*\.tmx$/;
const SAFE_TILESET_FILE = /^tilesets\/[a-z0-9][a-z0-9._-]*\.tsx$/;
const GID_MASK = 0x0fffffff;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function decodeXml(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    result[match[1]!] = decodeXml(match[2] ?? match[3] ?? "");
  }
  return result;
}

function integerAttribute(tag: string, name: string, fallback?: number): number | undefined {
  const raw = attributes(tag)[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) ? value : undefined;
}

function parseJsonObject(text: string, code: PreviewErrorCode, path: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(text) as unknown; }
  catch { throw new CoursePreviewError(code, `${path} is not valid JSON`, path); }
  if (!isRecord(value)) throw new CoursePreviewError(code, `${path} must be a JSON object`, path);
  return value;
}

function parseProject(pack: CoursePack): ProjectMeta {
  const raw = pack["project.json"];
  if (raw === undefined) throw new CoursePreviewError("PROJECT_MISSING", "project.json is missing", "project.json");
  const value = parseJsonObject(raw, "PROJECT_INVALID", "project.json");
  if (value.editorSchema !== 1 || typeof value.id !== "string" || typeof value.slug !== "string" || typeof value.title !== "string" ||
    !isRecord(value.start) || typeof value.start.mapId !== "string" || !isRecord(value.start.spawn) || !Array.isArray(value.maps) || !Array.isArray(value.tilesets)) {
    throw new CoursePreviewError("PROJECT_INVALID", "project.json is missing required entry metadata", "project.json");
  }
  const spawn = value.start.spawn;
  const direction = value.start.spawnDirection ?? "down";
  if (!Number.isInteger(spawn.x) || !Number.isInteger(spawn.y) || Number(spawn.x) < 0 || Number(spawn.y) < 0 ||
    !["up", "down", "left", "right"].includes(String(direction))) {
    throw new CoursePreviewError("PROJECT_INVALID", "project.json has an invalid spawn", "project.json");
  }
  const maps = value.maps.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string" || typeof item.file !== "string" ||
      !SAFE_MAP_FILE.test(item.file) || !Number.isInteger(item.width) || !Number.isInteger(item.height) || Number(item.width) <= 0 || Number(item.height) <= 0) {
      throw new CoursePreviewError("PROJECT_INVALID", `project.json maps[${index}] is invalid`, "project.json");
    }
    return { id: item.id, name: item.name, file: item.file, width: Number(item.width), height: Number(item.height) };
  });
  const tilesets = value.tilesets.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.file !== "string" || !SAFE_TILESET_FILE.test(item.file) ||
      !Number.isInteger(item.tileWidth) || !Number.isInteger(item.tileHeight) || Number(item.tileWidth) < 8 || Number(item.tileHeight) < 8) {
      throw new CoursePreviewError("PROJECT_INVALID", `project.json tilesets[${index}] is invalid`, "project.json");
    }
    return { id: item.id, file: item.file, tileWidth: Number(item.tileWidth), tileHeight: Number(item.tileHeight) };
  });
  return {
    id: value.id, slug: value.slug, title: value.title,
    start: { mapId: value.start.mapId, spawn: { x: Number(spawn.x), y: Number(spawn.y) }, spawnDirection: direction as ProjectMeta["start"]["spawnDirection"] },
    maps, tilesets,
  };
}

function parseTmx(text: string, path: string): ParsedTmx {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new CoursePreviewError("MAP_INVALID", "TMX must not contain DTD or entity declarations", path);
  const mapTag = text.match(/<map\b[^>]*>/)?.[0];
  if (!mapTag) throw new CoursePreviewError("MAP_INVALID", "TMX is missing its <map> root", path);
  const mapAttributes = attributes(mapTag);
  if ((mapAttributes.orientation ?? "orthogonal") !== "orthogonal" || mapAttributes.infinite === "1") {
    throw new CoursePreviewError("MAP_INVALID", "Only finite orthogonal TMX maps are supported", path);
  }
  const width = integerAttribute(mapTag, "width");
  const height = integerAttribute(mapTag, "height");
  const tileWidth = integerAttribute(mapTag, "tilewidth");
  const tileHeight = integerAttribute(mapTag, "tileheight");
  if (!width || !height || !tileWidth || !tileHeight || width > 200 || height > 200 || tileWidth < 8 || tileHeight < 8 || tileWidth > 128 || tileHeight > 128 || width * tileWidth > 6400 || height * tileHeight > 6400) {
    throw new CoursePreviewError("MAP_INVALID", "TMX dimensions or tile sizes are invalid", path);
  }
  const references: MapReference[] = [];
  for (const match of text.matchAll(/<tileset\b[^>]*>/g)) {
    const tag = match[0];
    const source = attributes(tag).source;
    const firstGid = integerAttribute(tag, "firstgid");
    if (!source || !firstGid || firstGid < 1) throw new CoursePreviewError("MAP_INVALID", "TMX tileset references need source and firstgid", path);
    references.push({ firstGid, source });
  }
  const layers: PreviewLayer[] = [];
  for (const match of text.matchAll(/<layer\b[^>]*>([\s\S]*?)<\/layer>/g)) {
    const tag = match[0].slice(0, match[0].indexOf(">") + 1);
    const layerAttributes = attributes(tag);
    const name = layerAttributes.name ?? layerAttributes.id ?? "";
    const dataTag = match[1]!.match(/<data\b[^>]*>([\s\S]*?)<\/data>/)?.[0];
    if (!dataTag) throw new CoursePreviewError("MAP_INVALID", `Layer ${name} is missing tile data`, path);
    const dataAttributes = attributes(dataTag.slice(0, dataTag.indexOf(">") + 1));
    if ((dataAttributes.encoding ?? "csv").toLowerCase() !== "csv") {
      throw new CoursePreviewError("MAP_INVALID", `Layer ${name} must use CSV tile data`, path);
    }
    const csv = dataTag.slice(dataTag.indexOf(">") + 1, dataTag.lastIndexOf("</data>"));
    const cells = csv.split(",").map((cell) => cell.trim()).filter(Boolean).map(Number);
    if (cells.length !== width * height || cells.some((cell) => !Number.isInteger(cell) || cell < 0)) {
      throw new CoursePreviewError("MAP_INVALID", `Layer ${name} must contain width × height non-negative integers`, path);
    }
    layers.push({ name, visible: layerAttributes.visible !== "0", collision: name.toLowerCase().includes("collision"), cells });
  }
  if (layers.filter((layer) => !layer.collision).length === 0) throw new CoursePreviewError("MAP_INVALID", "TMX has no visual tile layer", path);
  return { width, height, tileWidth, tileHeight, references, layers };
}

function parseTsx(text: string, path: string, fallback?: { tileWidth: number; tileHeight: number }): ParsedTsx {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new CoursePreviewError("TILESET_MISSING", "TSX must not contain DTD or entity declarations", path);
  const root = text.match(/<tileset\b[^>]*>/)?.[0];
  if (!root) throw new CoursePreviewError("TILESET_MISSING", "TSX is missing its <tileset> root", path);
  const tileWidth = integerAttribute(root, "tilewidth", fallback?.tileWidth);
  const tileHeight = integerAttribute(root, "tileheight", fallback?.tileHeight);
  const imageTag = text.match(/<image\b[^>]*>/)?.[0];
  const imageWidth = imageTag ? integerAttribute(imageTag, "width") : undefined;
  const imageHeight = imageTag ? integerAttribute(imageTag, "height") : undefined;
  const tileCount = integerAttribute(root, "tilecount") ?? Math.max(1, [...text.matchAll(/<tile\b[^>]*>/g)].length,
    imageWidth && imageHeight && tileWidth && tileHeight ? Math.floor(imageWidth / tileWidth) * Math.floor(imageHeight / tileHeight) : 1);
  const columns = integerAttribute(root, "columns") ?? (imageWidth && tileWidth ? Math.max(1, Math.floor(imageWidth / tileWidth)) : 1);
  const margin = integerAttribute(root, "margin") ?? 0;
  const spacing = integerAttribute(root, "spacing") ?? 0;
  if (!tileWidth || !tileHeight || tileWidth < 8 || tileHeight < 8 || tileWidth > 128 || tileHeight > 128 || tileCount < 1 || columns < 1 || margin < 0 || spacing < 0) {
    throw new CoursePreviewError("TILESET_MISSING", "TSX tile metadata is invalid", path);
  }
  return {
    tileWidth, tileHeight, tileCount, columns,
    margin, spacing,
    imageSource: imageTag ? attributes(imageTag).source : undefined,
    imageWidth, imageHeight,
  };
}

function resolvePackageReference(fromFile: string, source: string): string {
  const clean = source.split(/[?#]/, 1)[0]!;
  if (/^(?:media|sounds|maps|tilesets)\//.test(clean)) return clean;
  if (clean.startsWith("/")) return clean.slice(1);
  const parts = fromFile.split("/").slice(0, -1);
  for (const segment of clean.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) throw new CoursePreviewError("MAP_INVALID", "Package reference escapes the course root", fromFile);
      parts.pop();
    } else parts.push(segment);
  }
  return parts.join("/");
}

function sameOriginUrl(source: string): URL | null {
  const base = globalThis.location?.href;
  if (!base) return null;
  try {
    const url = new URL(source, base);
    return url.origin === new URL(base).origin ? url : null;
  } catch { return null; }
}

function packKeyFromUrl(url: URL): string | null {
  const apiFile = /^\/api\/v1\/courses\/[^/]+\/files\/(.+)$/.exec(url.pathname);
  const path = apiFile?.[1] ?? url.pathname.replace(/^\/+/, "");
  return /^(?:media|sounds)\//.test(path) ? path : null;
}

function assertLocalSvg(svg: string, path: string): void {
  if (!svg.trimStart().startsWith("<svg")) throw new CoursePreviewError("MEDIA_INVALID", `SVG image is invalid: ${path}`, path);
  if (/(?:href|src)\s*=\s*["'](?:https?:)?\/\//i.test(svg) || /url\(\s*["']?(?:https?:)?\/\//i.test(svg) || /@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i.test(svg)) {
    throw new CoursePreviewError("MEDIA_EXTERNAL_FORBIDDEN", "SVG artwork must not reference third-party resources", path);
  }
}

function imageDataUri(path: string, content: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  const mime = MIME_BY_EXTENSION[extension];
  if (!mime) throw new CoursePreviewError("MEDIA_INVALID", `Unsupported image type: ${path}`, path);
  const trimmed = content.trim();
  if (trimmed.startsWith("data:")) {
    if (!new RegExp(`^data:${mime.replace("+", "\\+")};base64,`, "i").test(trimmed)) {
      throw new CoursePreviewError("MEDIA_INVALID", `Image MIME does not match ${path}`, path);
    }
    if (extension === "svg") {
      try { assertLocalSvg(new TextDecoder().decode(Uint8Array.from(atob(trimmed.slice(trimmed.indexOf(",") + 1)), (character) => character.charCodeAt(0))), path); }
      catch (error) {
        if (error instanceof CoursePreviewError) throw error;
        throw new CoursePreviewError("MEDIA_INVALID", `SVG image is invalid: ${path}`, path);
      }
    }
    return trimmed;
  }
  if (extension === "svg") {
    assertLocalSvg(trimmed, path);
    return `data:${mime};charset=utf-8,${encodeURIComponent(trimmed)}`;
  }
  const base64 = trimmed.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 === 1) {
    throw new CoursePreviewError("MEDIA_INVALID", `Image is not valid base64: ${path}`, path);
  }
  return `data:${mime};base64,${base64}`;
}

function resolveImage(pack: CoursePack, tilesetFile: string, source: string): string {
  if (source.startsWith("data:")) {
    const extension = /^data:image\/svg\+xml/i.test(source) ? "svg" : /^data:image\/(png|jpeg|webp|gif)/i.exec(source)?.[1]?.toLowerCase() ?? "";
    return imageDataUri(`media/inline.${extension}`, source);
  }
  if (/^https?:\/\//i.test(source) || source.startsWith("//")) {
    const url = sameOriginUrl(source);
    if (!url) throw new CoursePreviewError("MEDIA_EXTERNAL_FORBIDDEN", "Third-party image URLs are not allowed", source);
    const key = packKeyFromUrl(url);
    if (key && pack[key] !== undefined) return imageDataUri(key, pack[key]!);
    return url.toString();
  }
  const key = resolvePackageReference(tilesetFile, source);
  if (!/^(?:media|sounds)\//.test(key)) throw new CoursePreviewError("MEDIA_INVALID", `Image must be inside media/ or sounds/: ${source}`, source);
  const content = pack[key];
  if (content === undefined) {
    if (source.startsWith("/")) return source;
    throw new CoursePreviewError("MEDIA_MISSING", `Packaged image is missing: ${key}`, key);
  }
  if (/^https?:\/\//i.test(content.trim()) || content.trim().startsWith("//")) {
    const url = sameOriginUrl(content.trim());
    if (!url) throw new CoursePreviewError("MEDIA_EXTERNAL_FORBIDDEN", "Third-party image URLs are not allowed", key);
    return url.toString();
  }
  return imageDataUri(key, content);
}

function tilesetIdForFile(project: ProjectMeta, file: string): string {
  return project.tilesets.find((tileset) => tileset.file === file)?.id ?? file.slice("tilesets/".length, -".tsx".length);
}

function buildTilesets(pack: CoursePack, project: ProjectMeta, mapFile: string, parsedMap: ParsedTmx): PreviewTileset[] {
  const loaded = new Map<string, ParsedTsx>();
  const load = (file: string) => {
    const existing = loaded.get(file);
    if (existing) return existing;
    const text = pack[file];
    if (text === undefined) throw new CoursePreviewError("TILESET_MISSING", `Tileset file is missing: ${file}`, file);
    const parsed = parseTsx(text, file, project.tilesets.find((tileset) => tileset.file === file));
    loaded.set(file, parsed);
    return parsed;
  };
  for (const tileset of project.tilesets) load(tileset.file);
  const explicit = new Map<string, { firstGid: number; file: string }>();
  for (const reference of parsedMap.references) {
    const file = resolvePackageReference(mapFile, reference.source);
    if (!SAFE_TILESET_FILE.test(file)) throw new CoursePreviewError("TILESET_MISSING", `Invalid TMX tileset reference: ${reference.source}`, mapFile);
    load(file);
    if (explicit.has(file)) throw new CoursePreviewError("MAP_INVALID", `Duplicate tileset reference: ${file}`, mapFile);
    explicit.set(file, { firstGid: reference.firstGid, file });
  }
  const assigned = new Map<string, number>();
  for (const [file, reference] of explicit) assigned.set(file, reference.firstGid);
  const occupied = [...assigned.entries()].map(([file, firstGid]) => ({ file, firstGid, end: firstGid + load(file).tileCount }));
  let nextGid = 1;
  for (const tileset of project.tilesets) {
    if (assigned.has(tileset.file)) continue;
    while (occupied.some((range) => nextGid >= range.firstGid && nextGid < range.end)) nextGid += 1;
    assigned.set(tileset.file, nextGid);
    occupied.push({ file: tileset.file, firstGid: nextGid, end: nextGid + load(tileset.file).tileCount });
    nextGid += load(tileset.file).tileCount;
  }
  const result: PreviewTileset[] = [];
  for (const [file, firstGid] of assigned) {
    const parsed = load(file);
    const used = parsedMap.layers.some((layer) => !layer.collision && layer.cells.some((cell) => {
      const gid = cell & GID_MASK;
      return gid >= firstGid && gid < firstGid + parsed.tileCount;
    }));
    let image: string | undefined;
    if (used) {
      if (!parsed.imageSource) throw new CoursePreviewError("TILESET_IMAGE_MISSING", `Tileset has no image: ${file}`, file);
      image = resolveImage(pack, file, parsed.imageSource);
    } else if (parsed.imageSource) image = resolveImage(pack, file, parsed.imageSource);
    result.push({
      id: tilesetIdForFile(project, file), file, firstGid, tileCount: parsed.tileCount, columns: parsed.columns,
      tileWidth: parsed.tileWidth, tileHeight: parsed.tileHeight, margin: parsed.margin, spacing: parsed.spacing,
      image, imageWidth: parsed.imageWidth, imageHeight: parsed.imageHeight,
    });
  }
  result.sort((a, b) => a.firstGid - b.firstGid);
  let cursor = 1;
  for (const tileset of result) {
    if (tileset.firstGid < cursor) throw new CoursePreviewError("MAP_INVALID", `Overlapping tileset GID ranges at ${tileset.file}`, mapFile);
    cursor = tileset.firstGid + tileset.tileCount;
  }
  for (const layer of parsedMap.layers) {
    if (layer.collision) continue;
    for (const cell of layer.cells) {
      const gid = cell & GID_MASK;
      if (gid !== 0 && !result.some((tileset) => gid >= tileset.firstGid && gid < tileset.firstGid + tileset.tileCount)) {
        throw new CoursePreviewError("MAP_INVALID", `Tile GID ${gid} has no tileset`, mapFile);
      }
    }
  }
  return result;
}

export function parseCoursePreview(pack: CoursePack): CoursePreview {
  if (!isRecord(pack)) throw new CoursePreviewError("PROJECT_INVALID", "Course pack must be an object");
  if (pack["course.json"] !== undefined || pack["start.txt"] !== undefined) {
    throw new CoursePreviewError("LEGACY_FORMAT_REMOVED", "Legacy course packages must be republished");
  }
  const project = parseProject(pack);
  const meta = project.maps.find((map) => map.id === project.start.mapId);
  if (!meta) throw new CoursePreviewError("START_MAP_MISSING", `Entry map does not exist: ${project.start.mapId}`, "project.json");
  const mapText = pack[meta.file];
  if (mapText === undefined) throw new CoursePreviewError("MAP_MISSING", `Entry map file is missing: ${meta.file}`, meta.file);
  const parsedMap = parseTmx(mapText, meta.file);
  if (parsedMap.width !== meta.width || parsedMap.height !== meta.height || parsedMap.tileWidth < 8 || parsedMap.tileHeight < 8) {
    throw new CoursePreviewError("MAP_INVALID", "TMX dimensions do not match project.json", meta.file);
  }
  if (project.start.spawn.x >= parsedMap.width || project.start.spawn.y >= parsedMap.height ||
    parsedMap.layers.some((layer) => layer.collision && layer.cells[project.start.spawn.y * parsedMap.width + project.start.spawn.x] !== 0)) {
    throw new CoursePreviewError("SPAWN_BLOCKED", "Spawn is outside the map or blocked", "project.json");
  }
  return {
    project,
    map: {
      id: meta.id, name: meta.name, file: meta.file,
      width: parsedMap.width, height: parsedMap.height, tileWidth: parsedMap.tileWidth, tileHeight: parsedMap.tileHeight,
      pixelWidth: parsedMap.width * parsedMap.tileWidth, pixelHeight: parsedMap.height * parsedMap.tileHeight,
      layers: parsedMap.layers, tilesets: buildTilesets(pack, project, meta.file, parsedMap),
    },
    spawn: { ...project.start.spawn, direction: project.start.spawnDirection },
  };
}
