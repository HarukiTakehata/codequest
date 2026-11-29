import { z } from "zod";
import {
  challengeSchema, conditionSchema, eventSchema, idSchema, judgeSchema,
  licenseSchema, mapModelSchema, projectSchema, tilesetModelSchema,
  type ChallengeJson, type Condition, type EventBlock, type JudgeJson, type LicenseEntry,
  type ProjectJson,
} from "../course-format";
import { sha256Hex } from "../crypto";
import { HttpError } from "../http-error";
import {
  decodeBase64, isMediaPath, isRecord, isSafeEditorPath, mediaIdFromPath, mimeForPath,
  type NormalizedEditorBundle,
} from "./bundle";
import { DATABASE_TYPES, EDITOR_LIMITS } from "./schema";

export interface ValidationIssue {
  code: string;
  severity: "error" | "warning" | "info";
  path: string;
  jsonPath?: string;
  line?: number;
  column?: number;
  message: string;
  hint?: string;
  docUrl?: string;
}

export interface ValidationStats {
  errors: number;
  warnings: number;
  files: number;
  blocks: number;
}

export interface CatalogMedia {
  mediaId: string;
  path: string;
  mime: string;
  size: number;
  sha256: string;
  license?: LicenseEntry;
  pack?: string | null;
}

export type MediaCatalog = ReadonlyMap<string, CatalogMedia>;

export interface ResolvedMedia extends CatalogMedia {
  bytes?: Uint8Array;
}

interface ParsedMap {
  id: string;
  file: string;
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  collision: Set<number>;
  eventIds: string[];
  model?: unknown;
}

interface ParsedEvent {
  id: string;
  path: string;
  blocks: EventBlock[];
  trigger: z.infer<typeof eventSchema>["trigger"];
}

interface ParsedJudge {
  id: string;
  path: string;
  judge: JudgeJson;
  sealed: boolean;
}

export interface EditorValidationResult {
  ok: boolean;
  diagnostics: ValidationIssue[];
  issues: ValidationIssue[];
  summary: ValidationStats;
  stats: ValidationStats;
  project?: ProjectJson;
  files: Record<string, string>;
  maps: ParsedMap[];
  events: ParsedEvent[];
  challenges: ChallengeJson[];
  judges: ParsedJudge[];
  licenses: LicenseEntry[];
  media: ResolvedMedia[];
  warnings: ValidationIssue[];
}

const encoder = new TextEncoder();
const ALLOWED_FILE = /^(?:project\.json|maps\/[^/]+\.tmx|tilesets\/[^/]+\.tsx|media\/.+|sounds\/.+|events\/[^/]+\.json|database\/[^/]+\.json|challenges\/[^/]+\.json|judges\/[^/]+\.json|licenses\/[^/]+\.json|sealed\/judges\/[^/]+\.json)$/;
const DATABASE_FILES = new Set<string>(DATABASE_TYPES);

function issue(
  code: string, path: string, message: string, hint?: string,
  severity: ValidationIssue["severity"] = "error", jsonPath?: string,
): ValidationIssue {
  return { code, severity, path, message, ...(hint ? { hint } : {}), ...(jsonPath ? { jsonPath } : {}) };
}

function parseJson(text: string, path: string, diagnostics: ValidationIssue[]): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    diagnostics.push(issue("INVALID_JSON", path, "JSON 无法解析", "修正 JSON 语法后重试", "error", "$"));
    return null;
  }
}

function zodIssues(error: z.ZodError, path: string, fallback: string): ValidationIssue[] {
  return error.issues.map((item) => issue(
    fallback,
    path,
    item.message,
    "按 schema 修正该字段；未知字段不会被当作可执行逻辑",
    "error",
    item.path.length ? `$.${item.path.join(".")}` : "$",
  ));
}

function xmlAttribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`));
  return match?.[1];
}

function parseTmx(text: string, path: string, diagnostics: ValidationIssue[]): Omit<ParsedMap, "id" | "file"> | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    diagnostics.push(issue("MAP_INVALID", path, "TMX 不允许 DTD 或实体声明", "移除 DTD/ENTITY 后重试"));
    return null;
  }
  const mapTag = text.match(/<map\b[^>]*>/)?.[0];
  if (!mapTag) {
    diagnostics.push(issue("MAP_INVALID", path, "缺少 <map> 根元素", "导出 Tiled 1.10 TMX"));
    return null;
  }
  const width = Number(xmlAttribute(mapTag, "width"));
  const height = Number(xmlAttribute(mapTag, "height"));
  const tileWidth = Number(xmlAttribute(mapTag, "tilewidth"));
  const tileHeight = Number(xmlAttribute(mapTag, "tileheight"));
  if (![width, height, tileWidth, tileHeight].every(Number.isFinite) || width <= 0 || height <= 0) {
    diagnostics.push(issue("MAP_INVALID", path, "TMX 缺少有效宽高或 tile 尺寸", "设置 width/height/tilewidth/tileheight"));
    return null;
  }
  const collision = new Set<number>();
  const eventIds: string[] = [];
  let ground = false;
  for (const layerMatch of text.matchAll(/<layer\b[^>]*>([\s\S]*?)<\/layer>/g)) {
    const tag = layerMatch[0]!.slice(0, layerMatch[0]!.indexOf(">") + 1);
    const name = (xmlAttribute(tag, "name") ?? xmlAttribute(tag, "id") ?? "").toLowerCase();
    if (name === "ground" || name.startsWith("ground-")) ground = true;
    const data = layerMatch[1]!.match(/<data\b[^>]*>([\s\S]*?)<\/data>/)?.[1];
    if (data && (name.includes("collision") || ground)) {
      const cells = data.split(",").map((cell) => cell.trim()).filter((cell) => cell.length > 0).map(Number);
      if (cells.length !== width * height || cells.some((cell) => !Number.isInteger(cell))) {
        diagnostics.push(issue("MAP_INVALID", path, `图层 ${name} 的 CSV 数据必须正好包含 width × height 个整数`, "重新导出 TMX"));
      }
      if (name.includes("collision")) cells.forEach((cell, index) => { if (cell === 1) collision.add(index); });
    }
  }
  for (const objectMatch of text.matchAll(/<object\b[^>]*>/g)) {
    const eventId = xmlAttribute(objectMatch[0], "eventId") ?? xmlAttribute(objectMatch[0], "name");
    if (eventId) eventIds.push(eventId);
  }
  if (!ground) diagnostics.push(issue("MAP_INVALID", path, "地图缺少 ground 图层", "保留唯一 ground 视觉层，空地图也不例外", "warning"));
  return { width, height, tileWidth, tileHeight, collision, eventIds };
}

interface ParsedTsx {
  tileWidth: number;
  tileHeight: number;
  columns?: number;
  rows?: number;
  imageMediaId?: string;
  imageSource?: string;
  tileCount: number;
  tiles: Array<{ tileKey?: string; x?: number; y?: number; collision: boolean }>;
}

function tsxProperties(text: string): Map<string, string> {
  const properties = new Map<string, string>();
  for (const match of text.matchAll(/<property\b([^>]*?)(?:\/>|>([\s\S]*?)<\/property>)/g)) {
    const name = xmlAttribute(match[1]!, "name");
    if (name) properties.set(name, xmlAttribute(match[1]!, "value") ?? match[2] ?? "");
  }
  return properties;
}

/** TSX files are build artifacts, but imported Tiled projects may still provide them as input. */
function parseTsx(text: string, path: string, diagnostics: ValidationIssue[]): ParsedTsx | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    diagnostics.push(issue("TILESET_INVALID", path, "TSX 不允许 DTD 或实体声明", "移除 DTD/ENTITY 后重试"));
    return null;
  }
  const tag = text.match(/<tileset\b[^>]*>/)?.[0];
  if (!tag) {
    diagnostics.push(issue("TILESET_INVALID", path, "缺少 <tileset> 根元素", "导出 Tiled 1.10 TSX"));
    return null;
  }
  const tileWidth = Number(xmlAttribute(tag, "tilewidth"));
  const tileHeight = Number(xmlAttribute(tag, "tileheight"));
  if (![tileWidth, tileHeight].every((value) => Number.isInteger(value) && value > 0)) {
    diagnostics.push(issue("TILESET_INVALID", path, "TSX 缺少有效 tilewidth/tileheight", "设置正整数图块尺寸"));
    return null;
  }
  const inner = text.match(/<tileset\b[^>]*>([\s\S]*?)<\/tileset>/)?.[1] ?? text;
  const firstTile = inner.search(/<tile\b/);
  const rootProperties = tsxProperties(firstTile < 0 ? inner : inner.slice(0, firstTile));
  const columnsValue = xmlAttribute(tag, "columns");
  const columns = columnsValue === undefined ? undefined : Number(columnsValue);
  const rowsValue = rootProperties.get("rows");
  const rows = rowsValue === undefined ? undefined : Number(rowsValue);
  if (columns !== undefined && (!Number.isInteger(columns) || columns <= 0)) {
    diagnostics.push(issue("TILESET_INVALID", path, "TSX columns 必须是正整数", "修正图集列数"));
  }
  if (rows !== undefined && (!Number.isInteger(rows) || rows <= 0)) {
    diagnostics.push(issue("TILESET_INVALID", path, "TSX rows 属性必须是正整数", "修正图集行数"));
  }
  const imageMediaId = rootProperties.get("imageMediaId") || undefined;
  const imageSource = text.match(/<image\b[^>]*source\s*=\s*["']([^"']+)["']/)?.[1];
  if (imageSource && !/^(?:\.\.\/)?(?:media|sounds)\/[a-z0-9][a-z0-9._/-]*$/.test(imageSource)) {
    diagnostics.push(issue("E_PATH_UNSAFE", path, `TSX image source 不允许外部或非法路径: ${imageSource}`, "只引用课程包内 media/ 或 sounds/", "error", "$.image.source"));
  }
  const seen = new Set<string>();
  const tiles = [...inner.matchAll(/<tile\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tile>)/g)].map((match, index) => {
    const properties = tsxProperties(match[2] ?? "");
    const tileKey = properties.get("tileKey");
    const atlasX = properties.get("atlasX");
    const atlasY = properties.get("atlasY");
    const x = atlasX === undefined ? undefined : Number(atlasX);
    const y = atlasY === undefined ? undefined : Number(atlasY);
    const hasCodeQuestProps = tileKey !== undefined || atlasX !== undefined || atlasY !== undefined;
    if (hasCodeQuestProps) {
      const jsonPath = `$.tiles[${index}]`;
      if (!tileKey || tileKey.length > 64) diagnostics.push(issue("TILESET_INVALID", path, `图块 ${index} 的 tileKey 无效`, "使用稳定且长度不超过 64 的 tileKey", "error", jsonPath));
      else if (seen.has(tileKey)) diagnostics.push(issue("TILESET_INVALID", path, `图块 tileKey 重复: ${tileKey}`, "每个图块使用唯一 tileKey", "error", jsonPath));
      if ([x, y].some((value) => value !== undefined && (!Number.isInteger(value) || value < 0))) {
        diagnostics.push(issue("TILESET_INVALID", path, `图块 ${index} 的 atlasX/atlasY 必须是非负整数`, "按图集像素坐标填写", "error", jsonPath));
      }
      if (tileKey !== undefined && (x === undefined || y === undefined)) {
        diagnostics.push(issue("TILESET_INVALID", path, `图块 ${index} 缺少 atlasX/atlasY`, "同时写出 tileKey 与图集坐标", "error", jsonPath));
      }
      if (tileKey !== undefined) seen.add(tileKey);
    }
    const collision = properties.get("collision");
    if (collision !== undefined && collision !== "true" && collision !== "false") {
      diagnostics.push(issue("TILESET_INVALID", path, `图块 ${index} 的 collision 必须是布尔值`, "使用 true/false", "error", `$.tiles[${index}].collision`));
    }
    return { ...(tileKey ? { tileKey } : {}), ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }), collision: collision === "true" };
  });
  const tileCountValue = xmlAttribute(tag, "tilecount");
  const tileCount = tileCountValue === undefined ? tiles.length : Number(tileCountValue);
  if (tileCountValue !== undefined && !Number.isInteger(tileCount)) {
    diagnostics.push(issue("TILESET_INVALID", path, `TSX tilecount 无效: ${tileCountValue}`, "使用非负整数", "error", "$.tilecount"));
  } else if (tileCount !== tiles.length) {
    diagnostics.push(issue("TILESET_INVALID", path, `TSX tilecount=${tileCount} 与 ${tiles.length} 个 <tile> 不一致`, "重新导出 TSX", "warning"));
  }
  return {
    tileWidth, tileHeight,
    ...(columns !== undefined ? { columns } : {}),
    ...(rows !== undefined ? { rows } : {}),
    ...(imageMediaId ? { imageMediaId } : {}),
    ...(imageSource ? { imageSource } : {}),
    tileCount, tiles,
  };
}

function collectBlocks(
  blocks: EventBlock[], path: string, eventId: string, diagnostics: ValidationIssue[],
  context: {
    blockIds: Set<string>; blockCount: { value: number }; mediaRefs: Set<string>;
    challengeRefs: Set<string>; itemRefs: Set<string>; skillRefs: Set<string>;
    enemyRefs: Set<string>; questRefs: Set<string>; eventRefs: Set<string>; changes: Array<{ mapId: string; jsonPath: string }>;
  },
  depth = 1,
): void {
  if (depth > EDITOR_LIMITS.maxBlockDepth) {
    diagnostics.push(issue("BUDGET_EXCEEDED", path, `事件 ${eventId} 的块嵌套超过 ${EDITOR_LIMITS.maxBlockDepth} 层`, "减少嵌套层级", "error", `$.blocks[${depth - 1}]`));
    return;
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    const jsonPath = `$.blocks[${index}]`;
    context.blockCount.value += 1;
    if (context.blockIds.has(block.id)) {
      diagnostics.push(issue("EVENT_REF_BROKEN", path, `事件 ${eventId} 的块 id 重复: ${block.id}`, "为每个块分配稳定且唯一的 id", "error", `${jsonPath}.id`));
    }
    context.blockIds.add(block.id);
    if (block.type === "choice") {
      block.options.forEach((option) => collectBlocks(option.then, path, eventId, diagnostics, context, depth + 1));
      if (block.cancel) collectBlocks(block.cancel, path, eventId, diagnostics, context, depth + 1);
    } else if (block.type === "branch") {
      collectCondition(block.cond, path, diagnostics, context, `${jsonPath}.cond`);
      collectBlocks(block.then, path, eventId, diagnostics, context, depth + 1);
      collectBlocks(block.else, path, eventId, diagnostics, context, depth + 1);
    } else if (block.type === "gate") {
      collectCondition(block.cond, path, diagnostics, context, `${jsonPath}.cond`);
    } else if (block.type === "battle") {
      context.enemyRefs.add(block.enemyId);
      collectBlocks(block.onWin, path, eventId, diagnostics, context, depth + 1);
      collectBlocks(block.onLose, path, eventId, diagnostics, context, depth + 1);
    } else if (block.type === "token") {
      context.challengeRefs.add(block.challengeId);
      collectBlocks(block.onSuccess, path, eventId, diagnostics, context, depth + 1);
      collectBlocks(block.onFail, path, eventId, diagnostics, context, depth + 1);
    } else if (block.type === "item") {
      context.itemRefs.add(block.itemId);
    } else if (block.type === "skill") {
      context.skillRefs.add(block.skillId);
    } else if (block.type === "quest") {
      context.questRefs.add(block.questId);
    } else if (block.type === "move" && block.target !== "player") {
      context.eventRefs.add(block.target);
    } else if (block.type === "bgm" && block.mediaId) {
      context.mediaRefs.add(block.mediaId);
    } else if (block.type === "sfx") {
      context.mediaRefs.add(block.mediaId);
    } else if (block.type === "challenge") {
      context.challengeRefs.add(block.challengeId);
    } else if (block.type === "changeMap") {
      context.changes.push({ mapId: block.mapId, jsonPath: `${jsonPath}.mapId` });
    } else if (block.type === "cinematic" && block.mode === "pan" && (!block.to || !block.ms)) {
      diagnostics.push(issue("PROJECT_INVALID", path, "cinematic.pan 必须同时提供 to 与 ms", "补齐镜头目标坐标和时长", "error", jsonPath));
    }
  }
}

function collectCondition(
  condition: Condition, path: string, diagnostics: ValidationIssue[],
  context: Parameters<typeof collectBlocks>[4], jsonPath: string,
): void {
  const parsed = conditionSchema.safeParse(condition);
  if (!parsed.success) {
    diagnostics.push(...zodIssues(parsed.error, path, "PROJECT_INVALID").map((item) => ({ ...item, jsonPath })));
    return;
  }
  const value = parsed.data;
  if (value.kind === "hasItem") context.itemRefs.add(value.itemId);
  else if (value.kind === "questIs") context.questRefs.add(value.questId);
  else if (value.kind === "all" || value.kind === "any") value.conditions.forEach((child, index) => collectCondition(child, path, diagnostics, context, `${jsonPath}.conditions[${index}]`));
  else if (value.kind === "not") collectCondition(value.condition, path, diagnostics, context, `${jsonPath}.condition`);
}

function licenseCovers(license: LicenseEntry, media: CatalogMedia): boolean {
  if (license.asset) return license.asset === media.mediaId;
  return Boolean(license.pack && (media.pack === license.pack || media.mediaId.startsWith(`${license.pack}/`)));
}

function detectMapCycles(graph: Map<string, Set<string>>, diagnostics: ValidationIssue[], paths: Map<string, string>): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (mapId: string) => {
    if (visited.has(mapId)) return;
    if (visiting.has(mapId)) {
      diagnostics.push(issue("CYCLIC_CHANGE_MAP", paths.get(mapId) ?? "project.json", `地图切换形成循环: ${[...visiting, mapId].join(" -> ")}`, "为循环增加完成条件或移除一条 changeMap 边"));
      return;
    }
    visiting.add(mapId);
    for (const target of graph.get(mapId) ?? []) visit(target);
    visiting.delete(mapId);
    visited.add(mapId);
  };
  for (const mapId of graph.keys()) visit(mapId);
}

async function resolveMedia(
  bundle: NormalizedEditorBundle, licenses: LicenseEntry[], catalog: MediaCatalog,
  referenced: Set<string>, diagnostics: ValidationIssue[],
): Promise<ResolvedMedia[]> {
  const resolved = new Map<string, ResolvedMedia>();
  for (const [path, text] of Object.entries(bundle.files)) {
    if (!isMediaPath(path)) continue;
    const mediaId = mediaIdFromPath(path);
    const mime = mimeForPath(path);
    if (mime === "application/octet-stream") {
      diagnostics.push(issue("UNSUPPORTED_MEDIA_TYPE", path, `不支持的媒体扩展名: ${path}`, "使用 PNG/JPEG/WebP/SVG/GIF/OGG/MP3/WAV/WOFF2"));
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = path.endsWith(".svg") ? encoder.encode(text) : decodeBase64(text);
    } catch (error) {
      diagnostics.push(issue("INVALID_REQUEST", path, error instanceof HttpError ? error.message : "媒体内容无法解码", "二进制媒体使用 base64，SVG 可使用文本"));
      continue;
    }
    if (bytes.byteLength > EDITOR_LIMITS.maxMediaBytes) {
      diagnostics.push(issue("PAYLOAD_TOO_LARGE", path, `媒体超过 ${EDITOR_LIMITS.maxMediaBytes} 字节限制`, "压缩媒体或改用后续分片上传"));
      continue;
    }
    if (mime === "image/svg+xml" && !new TextDecoder().decode(bytes).trimStart().startsWith("<svg")) {
      diagnostics.push(issue("UNSUPPORTED_MEDIA_TYPE", path, "SVG 内容缺少 <svg> 根元素", "提供合法 SVG 文本"));
      continue;
    }
    const sha256 = await sha256Hex(bytes);
    const media: ResolvedMedia = { mediaId, path, mime, size: bytes.byteLength, sha256, bytes };
    const license = licenses.find((candidate) => licenseCovers(candidate, media));
    if (!license) diagnostics.push(issue("E_LICENSE_MISSING", path, `媒体 ${mediaId} 缺少许可登记`, "在 licenses/*.json 按 asset 登记来源、作者与许可", "error", "$.asset"));
    resolved.set(mediaId, { ...media, license });
  }
  for (const mediaId of referenced) {
    if (resolved.has(mediaId)) continue;
    const catalogMedia = catalog.get(mediaId);
    if (!catalogMedia) {
      diagnostics.push(issue("E_MEDIA_NOT_FOUND", "project.json", `引用的媒体不存在: ${mediaId}`, "先通过 /api/v1/editor/media 上传，或在 media/ 提供文件", "error", "$.mediaId"));
      continue;
    }
    if (!catalogMedia.license) {
      diagnostics.push(issue("E_LICENSE_MISSING", catalogMedia.path, `媒体 ${mediaId} 缺少许可登记`, "补充 asset_licenses 记录后重试"));
    }
    resolved.set(mediaId, catalogMedia);
  }
  return [...resolved.values()];
}

export async function validateEditorBundle(
  bundle: NormalizedEditorBundle, catalog: MediaCatalog = new Map(),
): Promise<EditorValidationResult> {
  const diagnostics: ValidationIssue[] = [];
  const files = { ...bundle.files };
  if (bundle.project !== undefined) files["project.json"] = JSON.stringify(bundle.project);
  const paths = Object.keys(files);
  for (const path of paths) {
    if (!isSafeEditorPath(path)) diagnostics.push(issue("E_PATH_UNSAFE", path, `非法工程路径: ${path}`, "使用小写 ASCII 相对路径、正斜杠，禁止 .. 与绝对路径"));
    else if (!ALLOWED_FILE.test(path)) diagnostics.push(issue("E_PATH_UNSAFE", path, `路径不在课程包白名单内: ${path}`, "只保留 project/maps/tilesets/media/sounds/events/database/challenges/judges/licenses/sealed/judges"));
    if (path === "start.txt" || path === "course.json") {
      diagnostics.push(issue("LEGACY_FORMAT_REMOVED", path, "WebGAL 课程入口已废除", "迁移为 project.json + start.mapId/spawn；事件写入 events/*.json"));
    }
  }
  const sourceFileCount = paths.length + (bundle.maps ? Object.keys(bundle.maps).length : 0) + (bundle.tilesets ? Object.keys(bundle.tilesets).length : 0);
  if (sourceFileCount > EDITOR_LIMITS.maxFiles) diagnostics.push(issue("PAYLOAD_TOO_LARGE", "project.json", `工程文件数超过 ${EDITOR_LIMITS.maxFiles}`, "拆分课程或减少文件数"));
  const totalBytes = paths.reduce((sum, path) => sum + encoder.encode(files[path]!).byteLength, 0);
  if (totalBytes > EDITOR_LIMITS.maxProjectBytes) diagnostics.push(issue("PAYLOAD_TOO_LARGE", "project.json", `工程总体积超过 ${EDITOR_LIMITS.maxProjectBytes} 字节`, "减少文件体积；单媒体上限 2 MiB"));
  for (const path of paths) {
    if (!isMediaPath(path) && encoder.encode(files[path]!).byteLength > EDITOR_LIMITS.maxTextFileBytes) {
      diagnostics.push(issue("PAYLOAD_TOO_LARGE", path, `文本文件超过 ${EDITOR_LIMITS.maxTextFileBytes} 字节`, "拆分文件或减少内容"));
    }
  }

  let project: ProjectJson | undefined;
  const rawProject = files["project.json"];
  if (rawProject === undefined) {
    diagnostics.push(issue("PROJECT_MISSING", "project.json", "缺少 project.json", "从 project.json 的 start.mapId 与 spawn 声明入口"));
  } else {
    const value = parseJson(rawProject, "project.json", diagnostics);
    if (value !== null) {
      if (isRecord(value) && value.editorSchema !== undefined && value.editorSchema !== 1) {
        diagnostics.push(issue("SCHEMA_VERSION_UNSUPPORTED", "project.json", `不支持的 editorSchema: ${String(value.editorSchema)}`, "升级编辑器或按迁移说明降级", "error", "$.editorSchema"));
      }
      const parsed = projectSchema.safeParse(value);
      if (parsed.success) project = parsed.data;
      else diagnostics.push(...zodIssues(parsed.error, "project.json", "PROJECT_INVALID"));
    }
  }

  const maps: ParsedMap[] = [];
  const mapByFile = new Map<string, ParsedMap>();
  const mapById = new Map<string, ParsedMap>();
  const mediaRefs = new Set<string>();
  if (bundle.maps) {
    for (const [key, value] of Object.entries(bundle.maps)) {
      const path = `maps/${key}.tmx`;
      const parsed = mapModelSchema.safeParse(value);
      if (!parsed.success) {
        diagnostics.push(...zodIssues(parsed.error, path, "MAP_INVALID"));
        continue;
      }
      const model = parsed.data;
      if (key !== model.id) diagnostics.push(issue("MAP_INVALID", path, "maps 对象的键必须等于地图 id", "使用稳定 id 作为键", "error", "$.id"));
      if (model.layers.some((layer) => layer.data.length !== model.width * model.height)) {
        diagnostics.push(issue("MAP_INVALID", path, "地图层数据长度必须等于 width × height", "补足或裁剪层数据"));
      }
      const collision = new Set<number>();
      model.layers.forEach((layer) => { if (layer.kind === "collision") layer.data.forEach((cell, index) => { if (cell === 1) collision.add(index); }); });
      const map: ParsedMap = {
        id: model.id, file: path, width: model.width, height: model.height,
        tileWidth: model.tileWidth, tileHeight: model.tileHeight, collision,
        eventIds: model.objects.map((object) => object.eventId), model,
      };
      maps.push(map); mapByFile.set(path, map); mapById.set(map.id, map);
    }
  }
  for (const [path, text] of Object.entries(files)) {
    if (!/^maps\/[^/]+\.tmx$/.test(path)) continue;
    if (mapByFile.has(path)) continue;
    const parsed = parseTmx(text, path, diagnostics);
    if (!parsed) continue;
    const id = path.slice("maps/".length, -".tmx".length);
    const map: ParsedMap = { id, file: path, ...parsed };
    maps.push(map); mapByFile.set(path, map); mapById.set(map.id, map);
  }
  if (bundle.tilesets) {
    for (const [key, value] of Object.entries(bundle.tilesets)) {
      const parsed = tilesetModelSchema.safeParse(value);
      if (!parsed.success) diagnostics.push(...zodIssues(parsed.error, `tilesets/${key}.tsx`, "TILESET_MISSING"));
      else if (key !== parsed.data.id) diagnostics.push(issue("TILESET_MISSING", `tilesets/${key}.tsx`, "tilesets 对象的键必须等于图块集 id", "使用稳定 id 作为键"));
      else if (parsed.data.imageMediaId) mediaRefs.add(parsed.data.imageMediaId);
    }
  }
  for (const [path, text] of Object.entries(files)) {
    if (!/^tilesets\/[^/]+\.tsx$/.test(path)) continue;
    const id = path.slice("tilesets/".length, -".tsx".length);
    if (bundle.tilesets?.[id]) continue;
    const parsed = parseTsx(text, path, diagnostics);
    if (parsed?.imageMediaId) mediaRefs.add(parsed.imageMediaId);
  }

  const licenses: LicenseEntry[] = [];
  const licenseIds = new Set<string>();
  for (const [path, text] of Object.entries(files)) {
    if (!/^licenses\/[^/]+\.json$/.test(path)) continue;
    const value = parseJson(text, path, diagnostics);
    if (value === null) continue;
    const parsed = licenseSchema.safeParse(value);
    if (!parsed.success) diagnostics.push(...zodIssues(parsed.error, path, "LICENSE_INVALID"));
    else {
      if (licenseIds.has(parsed.data.id)) diagnostics.push(issue("LICENSE_INVALID", path, `许可 id 重复: ${parsed.data.id}`, "每个许可记录使用唯一 id"));
      licenseIds.add(parsed.data.id); licenses.push(parsed.data);
    }
  }

  const events: ParsedEvent[] = [];
  const eventById = new Map<string, ParsedEvent>();
  const blockCount = { value: 0 };
  const challengeRefs = new Set<string>();
  const itemRefs = new Set<string>(); const skillRefs = new Set<string>(); const enemyRefs = new Set<string>();
  const questRefs = new Set<string>(); const eventRefs = new Set<string>();
  const changes: Array<{ mapId: string; jsonPath: string; path: string }> = [];
  for (const [path, text] of Object.entries(files)) {
    if (!/^events\/[^/]+\.json$/.test(path)) continue;
    const value = parseJson(text, path, diagnostics);
    if (value === null) continue;
    const parsed = eventSchema.safeParse(value);
    if (!parsed.success) {
      diagnostics.push(...zodIssues(parsed.error, path, "EVENT_INVALID").map((item) =>
        item.code === "EVENT_INVALID" && item.jsonPath?.startsWith("$.blocks") && item.message.includes("200")
          ? issue("BUDGET_EXCEEDED", path, `事件块数超过 ${EDITOR_LIMITS.maxBlocksPerEvent}`, "拆分事件", "error", item.jsonPath)
          : item));
      continue;
    }
    const event = parsed.data;
    if (path !== `events/${event.id}.json`) diagnostics.push(issue("EVENT_REF_BROKEN", path, "事件文件名必须等于事件 id", "重命名文件或修正事件 id", "error", "$.id"));
    const changeOffset = changes.length;
    const blockOffset = blockCount.value;
    collectBlocks(event.blocks, path, event.id, diagnostics, {
      blockIds: new Set(), blockCount, mediaRefs, challengeRefs, itemRefs, skillRefs, enemyRefs,
      questRefs, eventRefs, changes,
    });
    for (let index = changeOffset; index < changes.length; index += 1) changes[index]!.path = path;
    if (blockCount.value - blockOffset > EDITOR_LIMITS.maxBlocksPerEvent) {
      diagnostics.push(issue("BUDGET_EXCEEDED", path, `事件 ${event.id} 的块总数超过 ${EDITOR_LIMITS.maxBlocksPerEvent}`, "拆分事件", "error", "$.blocks"));
    }
    const parsedEvent: ParsedEvent = { id: event.id, path, blocks: event.blocks, trigger: event.trigger };
    events.push(parsedEvent); eventById.set(event.id, parsedEvent);
  }

  for (const map of maps) {
    for (const eventId of map.eventIds) {
      if (!eventById.has(eventId)) diagnostics.push(issue("EVENT_REF_BROKEN", map.file, `地图 ${map.id} 引用的事件不存在: ${eventId}`, "添加对应 events/*.json 或移除地图对象"));
    }
  }

  const databaseIds = new Map<string, Set<string>>();
  for (const type of DATABASE_TYPES) databaseIds.set(type, new Set());
  for (const [path, text] of Object.entries(files)) {
    const match = path.match(/^database\/([^/]+)\.json$/);
    if (!match) continue;
    const type = match[1]!;
    if (!DATABASE_FILES.has(type)) { diagnostics.push(issue("PROJECT_INVALID", path, `未知数据库集合: ${type}`, "只使用 items/skills/classes/states/enemies")); continue; }
    const value = parseJson(text, path, diagnostics);
    if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.records)) {
      diagnostics.push(issue("DATABASE_INVALID", path, "数据库文件必须为 {schemaVersion:1,records:[]}", "按课程包格式修正"));
      continue;
    }
    for (const [index, record] of value.records.entries()) {
      if (!isRecord(record) || typeof record.id !== "string" || !idSchema.safeParse(record.id).success || typeof record.name !== "string") {
        diagnostics.push(issue("DATABASE_INVALID", path, `数据库记录 ${index} 缺少有效 id/name`, "每条记录提供稳定 id 与显示名", "error", `$.records[${index}]`));
        continue;
      }
      if (databaseIds.get(type)!.has(record.id)) diagnostics.push(issue("DATABASE_INVALID", path, `数据库 id 重复: ${record.id}`, "集合内保持 id 唯一"));
      databaseIds.get(type)!.add(record.id);
      if (typeof record.iconMediaId === "string") mediaRefs.add(record.iconMediaId);
      if (type === "classes" && Array.isArray(record.skillsToLearn)) {
        for (const learn of record.skillsToLearn) if (isRecord(learn) && typeof learn.skillId === "string") skillRefs.add(learn.skillId);
      }
    }
  }

  const judges: ParsedJudge[] = [];
  const judgeById = new Map<string, ParsedJudge>();
  for (const [path, text] of Object.entries(files)) {
    if (!/^(?:judges|sealed\/judges)\/[^/]+\.json$/.test(path)) continue;
    const value = parseJson(text, path, diagnostics);
    if (value === null) continue;
    const sealed = path.startsWith("sealed/");
    const judgeValue = isRecord(value) && "sealed" in value ? { ...value } : value;
    if (isRecord(judgeValue)) delete judgeValue.sealed;
    const parsed = judgeSchema.safeParse(judgeValue);
    if (!parsed.success) diagnostics.push(...zodIssues(parsed.error, path, "JUDGE_INVALID"));
    else if (sealed !== (isRecord(value) && value.sealed === true)) {
      diagnostics.push(issue("JUDGE_INVALID", path, sealed ? "sealed judge 必须声明 sealed:true" : "公开 judge 不得声明 sealed:true", "按路径前缀分流", "error", "$.sealed"));
    } else {
      if (judgeById.has(parsed.data.id)) diagnostics.push(issue("JUDGE_INVALID", path, `判题 id 重复: ${parsed.data.id}`, "公开与密封判题共用同一 id 命名空间"));
      const parsedJudge: ParsedJudge = { id: parsed.data.id, path, judge: parsed.data, sealed };
      judges.push(parsedJudge); judgeById.set(parsedJudge.id, parsedJudge);
    }
  }

  const challenges: ChallengeJson[] = [];
  const challengeById = new Map<string, ChallengeJson>();
  for (const [path, text] of Object.entries(files)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    const value = parseJson(text, path, diagnostics);
    if (value === null) continue;
    const parsed = challengeSchema.safeParse(value);
    if (!parsed.success) diagnostics.push(...zodIssues(parsed.error, path, "CHALLENGE_INVALID"));
    else {
      if (path !== `challenges/${parsed.data.id}.json`) diagnostics.push(issue("CHALLENGE_INVALID", path, "挑战文件名必须等于挑战 id", "重命名文件或修正 id"));
      if (challengeById.has(parsed.data.id)) diagnostics.push(issue("CHALLENGE_INVALID", path, `挑战 id 重复: ${parsed.data.id}`, "挑战 id 必须唯一"));
      challenges.push(parsed.data); challengeById.set(parsed.data.id, parsed.data);
    }
  }
  for (const challenge of challenges) {
    const judge = challenge.judge ? judgeById.get(challenge.judge) : undefined;
    if (challenge.judge && !judge) diagnostics.push(issue("CHALLENGE_JUDGE_MISMATCH", `challenges/${challenge.id}.json`, `挑战 ${challenge.id} 引用的判题不存在: ${challenge.judge}`, "添加公开或密封 judge", "error", "$.judge"));
    else if (judge?.judge.kind === "script" && (challenge.lang !== "javascript" || challenge.mode !== "code")) {
      diagnostics.push(issue("CHALLENGE_JUDGE_MISMATCH", `challenges/${challenge.id}.json`, "脚本判题要求 lang=javascript、mode=code", "调整挑战类型或改用 OI judge", "error", "$.judge"));
    }
  }

  if (project) {
    const seenMapIds = new Set<string>(); const seenMapFiles = new Set<string>();
    for (const meta of project.maps) {
      if (seenMapIds.has(meta.id)) diagnostics.push(issue("PROJECT_INVALID", "project.json", `地图 id 重复: ${meta.id}`, "地图 id 必须唯一", "error", "$.maps"));
      if (seenMapFiles.has(meta.file)) diagnostics.push(issue("PROJECT_INVALID", "project.json", `地图文件重复: ${meta.file}`, "地图文件必须唯一", "error", "$.maps"));
      seenMapIds.add(meta.id); seenMapFiles.add(meta.file);
      const map = mapByFile.get(meta.file);
      if (!map) diagnostics.push(issue("START_MAP_MISSING", meta.file, `地图文件不存在: ${meta.file}`, "导出 TMX 或在 EditorBundle.maps 提供地图"));
      else {
        if (map.id !== meta.id) diagnostics.push(issue("MAP_INVALID", meta.file, "地图文件名必须等于 project.maps[].id", "统一地图 id 与文件名"));
        if (map.width !== meta.width || map.height !== meta.height) diagnostics.push(issue("MAP_INVALID", meta.file, "TMX 宽高与 project.json 不一致", "重新导出地图"));
      }
    }
    const seenTilesets = new Set<string>(); const seenTilesetFiles = new Set<string>();
    for (const meta of project.tilesets) {
      if (seenTilesets.has(meta.id) || seenTilesetFiles.has(meta.file)) diagnostics.push(issue("TILESET_MISSING", meta.file, "图块集 id/file 必须唯一", "修正 project.tilesets"));
      seenTilesets.add(meta.id); seenTilesetFiles.add(meta.file);
      if (!files[meta.file] && !bundle.tilesets?.[meta.id]) diagnostics.push(issue("TILESET_MISSING", meta.file, `图块集不存在: ${meta.file}`, "导出 TSX 或在 EditorBundle.tilesets 提供图块集"));
      if (meta.imageMediaId) mediaRefs.add(meta.imageMediaId);
    }
    const start = mapById.get(project.start.mapId) ?? mapByFile.get(project.maps.find((meta) => meta.id === project!.start.mapId)?.file ?? "");
    if (!start) diagnostics.push(issue("START_MAP_MISSING", "project.json", `起始地图不存在: ${project.start.mapId}`, "从 project.maps 选择已有地图", "error", "$.start.mapId"));
    else {
      const { x, y } = project.start.spawn;
      if (x >= start.width || y >= start.height || start.collision.has(y * start.width + x)) {
        diagnostics.push(issue("SPAWN_BLOCKED", "project.json", `出生点 (${x},${y}) 越界或位于碰撞格`, "把出生点移到可通行格", "error", "$.start.spawn"));
      }
    }
    for (const quest of project.quests ?? []) questRefs.add(quest.id);
    for (const ref of questRefs) if (!(project.quests ?? []).some((quest) => quest.id === ref)) diagnostics.push(issue("EVENT_REF_BROKEN", "project.json", `任务引用不存在: ${ref}`, "在 project.quests 定义任务", "error", "$.quests"));
  }

  for (const ref of challengeRefs) if (!challengeById.has(ref)) diagnostics.push(issue("EVENT_REF_BROKEN", "events", `挑战引用不存在: ${ref}`, "添加对应 challenges/*.json"));
  for (const ref of eventRefs) if (!eventById.has(ref)) diagnostics.push(issue("EVENT_REF_BROKEN", "events", `事件引用不存在: ${ref}`, "添加对应 events/*.json"));
  for (const [type, refs] of [["items", itemRefs], ["skills", skillRefs], ["enemies", enemyRefs]] as const) {
    for (const ref of refs) if (!databaseIds.get(type)!.has(ref)) diagnostics.push(issue("EVENT_REF_BROKEN", "database", `${type} 引用不存在: ${ref}`, `在 database/${type}.json 定义记录`));
  }
  const graph = new Map<string, Set<string>>();
  const graphPaths = new Map<string, string>();
  for (const map of maps) graph.set(map.id, new Set());
  for (const change of changes) {
    const event = eventById.get(change.path.slice("events/".length, -".json".length));
    const sourceMap = maps.find((map) => event && map.eventIds.includes(event.id));
    if (sourceMap) {
      graph.get(sourceMap.id)?.add(change.mapId);
      graphPaths.set(sourceMap.id, sourceMap.file);
    }
    if (project && !mapById.has(change.mapId) && !mapByFile.has(project.maps.find((meta) => meta.id === change.mapId)?.file ?? "")) {
      diagnostics.push(issue("EVENT_REF_BROKEN", change.path, `changeMap 目标不存在: ${change.mapId}`, "选择已有地图", "error", change.jsonPath));
    }
  }
  detectMapCycles(graph, diagnostics, graphPaths);

  for (const map of maps) {
    const count = events.filter((event) => map.eventIds.includes(event.id)).reduce((sum, event) => sum + countEventBlocks(event.blocks), 0);
    if (count > EDITOR_LIMITS.maxBlocksPerMap) diagnostics.push(issue("BUDGET_EXCEEDED", map.file, `地图 ${map.id} 的事件块超过 ${EDITOR_LIMITS.maxBlocksPerMap}`, "把部分事件移到其他地图"));
  }

  const media = await resolveMedia(bundle, licenses, catalog, mediaRefs, diagnostics);

  const errors = diagnostics.filter((entry) => entry.severity === "error").length;
  const warnings = diagnostics.filter((entry) => entry.severity === "warning").length;
  const stats: ValidationStats = { errors, warnings, files: paths.length + (bundle.maps ? Object.keys(bundle.maps).length : 0) + (bundle.tilesets ? Object.keys(bundle.tilesets).length : 0), blocks: blockCount.value };
  return {
    ok: errors === 0,
    diagnostics, issues: diagnostics, summary: stats, stats,
    project, files, maps, events, challenges, judges, licenses, media,
    warnings: diagnostics.filter((entry) => entry.severity !== "error"),
  };
}

export function countEventBlocks(blocks: EventBlock[]): number {
  let count = 0;
  const visit = (items: EventBlock[]) => {
    for (const block of items) {
      count += 1;
      if (block.type === "choice") { block.options.forEach((option) => visit(option.then)); if (block.cancel) visit(block.cancel); }
      else if (block.type === "branch") { visit(block.then); visit(block.else); }
      else if (block.type === "battle") { visit(block.onWin); visit(block.onLose); }
      else if (block.type === "token") { visit(block.onSuccess); visit(block.onFail); }
    }
  };
  visit(blocks);
  return count;
}

export async function sealedJudgesSha256(files: Record<string, string>): Promise<string> {
  const sealedFiles = Object.entries(files).filter(([path]) => path.startsWith("sealed/judges/") && path.endsWith(".json")).sort(([a], [b]) => a.localeCompare(b));
  return sha256Hex(JSON.stringify(sealedFiles));
}

