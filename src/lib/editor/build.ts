import type { z } from "zod";
import {
  mapModelSchema, tilesetModelSchema, type ChallengeJson, type LicenseEntry, type ProjectJson,
} from "../course-format";
import { sha256Hex } from "../crypto";
import { HttpError } from "../http-error";
import { isMediaPath, mimeForPath, type NormalizedEditorBundle } from "./bundle";
import {
  sealedJudgesSha256, validateEditorBundle, type EditorValidationResult,
  type MediaCatalog, type ResolvedMedia, type ValidationIssue,
} from "./validate";

export const BUILDER_TOOL = "cq-rpgjs-builder";
export const BUILDER_VERSION = "0.1.0";
export const SHELL_VERSION = "rpgjs-5.5.1-server-5.4.1-tiledmap-5.0.3-kit-0.1.0";

export interface ArtifactFile {
  path: string;
  sha256: string;
  size: number;
  mime: string;
  layer: "content";
}

export interface ArtifactManifest {
  schema: "1";
  course: { id: string; slug: string; title: string; langs: string[]; difficulty: string };
  version: string;
  shellVersion: string;
  entry: { mapId: string; spawn: { x: number; y: number }; spawnDirection?: "up" | "down" | "left" | "right" };
  files: ArtifactFile[];
  sealed: { judgesSha256: string; hiddenCaseCount: number };
  licenses: Array<{ asset: string; license: string; source: string }>;
  build: { tool: string; toolVersion: string; reproducible: boolean };
}

export interface MediaPlanItem {
  mediaId: string;
  path: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface BuildResponse {
  artifact: ArtifactManifest;
  generatedFiles: Record<string, string>;
  mediaPlan: MediaPlanItem[];
  warnings: ValidationIssue[];
}

export interface BuiltFile {
  path: string;
  sha256: string;
  size: number;
  mime: string;
  layer: "content" | "sealed";
  bytes: Uint8Array;
}

export interface PreparedBuild extends BuildResponse {
  contentFiles: BuiltFile[];
  sealedFiles: BuiltFile[];
  draftJson: string;
  validation: EditorValidationResult;
}

const encoder = new TextEncoder();

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function canonicalJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function builtFile(path: string, bytes: Uint8Array, layer: "content" | "sealed" = "content"): Promise<BuiltFile> {
  return { path, bytes, layer, size: bytes.byteLength, mime: mimeForPath(path), sha256: await sha256Hex(bytes) };
}

function mediaPath(media: ResolvedMedia | undefined): string | undefined {
  return media?.path;
}

type XmlProperty = { name: string; type: "string" | "int" | "bool"; value: string };

function xmlProperties(properties: XmlProperty[], indent: string): string {
  if (properties.length === 0) return "";
  const entries = properties.map((property) => `${indent}  <property name="${xml(property.name)}" type="${property.type}" value="${xml(property.value)}"/>`);
  return `\n${indent}<properties>\n${entries.join("\n")}\n${indent}</properties>`;
}

/**
 * Tiled custom properties are valid TSX and survive a Tiled save. Keep the
 * standard local tile id/GID layout, while carrying CodeQuest's stable key and
 * atlas rectangle separately; deriving either from columns would reorder or
 * relabel sparse Kenney tiles on a publish/open round trip.
 */
function generateTsx(
  meta: ProjectJson["tilesets"][number],
  model: z.infer<typeof tilesetModelSchema>,
  mediaById: Map<string, ResolvedMedia>,
): string {
  const imageMediaId = model.imageMediaId ?? meta.imageMediaId;
  const image = imageMediaId ? mediaPath(mediaById.get(imageMediaId)) : undefined;
  const tileWidth = model.tileWidth;
  const tileHeight = model.tileHeight;
  const imageTag = image ? `\n  <image source="../${xml(image)}" width="${model.tiles.reduce((max, tile) => Math.max(max, tile.x + tileWidth), 0)}" height="${model.tiles.reduce((max, tile) => Math.max(max, tile.y + tileHeight), 0)}"/>` : "";
  const columns = model.columns ?? Math.max(1, ...model.tiles.map((tile) => Math.floor(tile.x / tileWidth) + 1));
  const rows = model.rows ?? Math.max(1, Math.ceil(model.tiles.length / columns));
  const rootProperties: XmlProperty[] = [
    ...(imageMediaId ? [{ name: "imageMediaId", type: "string" as const, value: imageMediaId }] : []),
    { name: "rows", type: "int", value: String(rows) },
  ];
  const tiles = model.tiles.map((tile, tileIndex) => {
    const properties: XmlProperty[] = [
      { name: "tileKey", type: "string", value: tile.tileKey },
      { name: "atlasX", type: "int", value: String(tile.x) },
      { name: "atlasY", type: "int", value: String(tile.y) },
      ...(tile.collision ? [{ name: "collision", type: "bool" as const, value: "true" }] : []),
    ];
    return `  <tile id="${tileIndex}">${xmlProperties(properties, "    ")}\n  </tile>`;
  }).join("\n");
  const layout = `${model.margin === undefined ? "" : ` margin="${model.margin}"`}${model.spacing === undefined ? "" : ` spacing="${model.spacing}"`}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tileset version="1.10" tiledversion="1.10.3" name="${xml(meta.name)}" tilewidth="${tileWidth}" tileheight="${tileHeight}" tilecount="${model.tiles.length}" columns="${columns}"${layout}>${xmlProperties(rootProperties, "  ")}${imageTag}\n${tiles}\n</tileset>\n`;
}

function generateTmx(
  project: ProjectJson,
  model: z.infer<typeof mapModelSchema>,
  tilesetModels: Map<string, z.infer<typeof tilesetModelSchema>>,
): string {
  const firstGids = new Map<string, number>();
  let nextGid = 1;
  for (const tileset of project.tilesets) {
    firstGids.set(tileset.id, nextGid);
    nextGid += Math.max(1, tilesetModels.get(tileset.id)?.tiles.length ?? 1);
  }
  const layers = model.layers.map((layer) => {
    const cells = layer.data.map((cell) => {
      if (typeof cell === "number" || cell === null) return cell ?? 0;
      const tileIndex = tilesetModels.get(cell.tilesetId)?.tiles.findIndex((tile) => tile.tileKey === cell.tileKey) ?? -1;
      return tileIndex < 0 ? 0 : (firstGids.get(cell.tilesetId) ?? 1) + tileIndex;
    });
    const visibility = `${layer.visible ? "" : ' visible="0"'}${layer.opacity === 1 ? "" : ` opacity="${layer.opacity}"`}`;
    return ` <layer id="${xml(layer.id)}" name="${xml(layer.name)}" width="${model.width}" height="${model.height}"${visibility}>\n  <data encoding="csv">${cells.join(",")}</data>\n </layer>`;
  }).join("\n");
  const hitboxes: string[] = [];
  for (const layer of model.layers) {
    if (layer.kind !== "collision") continue;
    for (let y = 0; y < model.height; y += 1) {
      let x = 0;
      while (x < model.width) {
        if (layer.data[y * model.width + x] !== 1) { x += 1; continue; }
        const start = x;
        while (x < model.width && layer.data[y * model.width + x] === 1) x += 1;
        hitboxes.push(`   <object id="hit-${y}-${start}" x="${start * model.tileWidth}" y="${y * model.tileHeight}" width="${(x - start) * model.tileWidth}" height="${model.tileHeight}"/>`);
      }
    }
  }
  const objects = model.objects.map((object, index) => `   <object id="${index + 1}" name="${xml(object.eventId)}" eventId="${xml(object.eventId)}" x="${object.x * model.tileWidth}" y="${object.y * model.tileHeight}"${object.kind === "zone" ? ` width="${(object.width ?? 1) * model.tileWidth}" height="${(object.height ?? 1) * model.tileHeight}"` : ""}/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.10" tiledversion="1.10.3" orientation="orthogonal" renderorder="right-down" width="${model.width}" height="${model.height}" tilewidth="${model.tileWidth}" tileheight="${model.tileHeight}" infinite="0">\n${layers}\n <objectgroup name="hitboxes">\n${hitboxes.join("\n")}\n </objectgroup>\n <objectgroup name="events">\n${objects}\n </objectgroup>\n</map>\n`;
}

function publicChallenge(challenge: ChallengeJson): Record<string, unknown> {
  const { token: _token, ...publicValue } = challenge;
  return publicValue;
}

export async function buildEditorBundle(
  bundle: NormalizedEditorBundle, catalog: MediaCatalog = new Map(),
): Promise<PreparedBuild> {
  const validation = await validateEditorBundle(bundle, catalog);
  if (!validation.ok || !validation.project) {
    const first = validation.diagnostics.find((entry) => entry.severity === "error");
    if (first?.code === "SCHEMA_VERSION_UNSUPPORTED") throw new HttpError(409, first.code, first.message);
    if (first?.code === "PAYLOAD_TOO_LARGE") throw new HttpError(413, first.code, first.message);
    if (first?.code === "UNSUPPORTED_MEDIA_TYPE") throw new HttpError(415, first.code, first.message);
    if (first && ["E_PATH_UNSAFE", "E_LICENSE_MISSING", "E_MEDIA_NOT_FOUND", "E_HASH_MISMATCH", "LEGACY_FORMAT_REMOVED"].includes(first.code)) {
      throw new HttpError(422, first.code, first.message);
    }
    throw new HttpError(422, "VALIDATION_FAILED", `课程存在 ${validation.summary.errors} 个错误: ${first?.message ?? "请检查工程"}`);
  }
  const project = validation.project;
  const generatedFiles: Record<string, string> = {};
  const contentByPath = new Map<string, Uint8Array>();
  const sealedByPath = new Map<string, Uint8Array>();
  const mediaById = new Map(validation.media.map((media) => [media.mediaId, media]));

  for (const [path, text] of Object.entries(validation.files)) {
    if (path === "artifact.json" || isMediaPath(path)) continue;
    const bytes = encoder.encode(text);
    if (path.startsWith("sealed/")) sealedByPath.set(path, bytes);
    else contentByPath.set(path, bytes);
  }

  const tilesetModels = new Map<string, z.infer<typeof tilesetModelSchema>>();
  for (const [key, value] of Object.entries(bundle.tilesets ?? {})) {
    const parsed = tilesetModelSchema.parse(value);
    tilesetModels.set(key, parsed);
    generatedFiles[`tilesets/${key}.tsx`] = generateTsx(project.tilesets.find((meta) => meta.id === key)!, parsed, mediaById);
  }
  for (const map of validation.maps) {
    if (!map.model) continue;
    const model = mapModelSchema.parse(map.model);
    generatedFiles[map.file] = generateTmx(project, model, tilesetModels);
  }
  for (const [path, text] of Object.entries(generatedFiles)) contentByPath.set(path, encoder.encode(text));

  for (const challenge of validation.challenges) {
    const path = `challenges/${challenge.id}.json`;
    const publicJson = canonicalJson(publicChallenge(challenge));
    generatedFiles[path] = publicJson;
    contentByPath.set(path, encoder.encode(publicJson));
    if (challenge.token !== undefined) {
      sealedByPath.set(`sealed/challenges/${challenge.id}.json`, encoder.encode(canonicalJson({ schemaVersion: 1, id: challenge.id, token: challenge.token })));
    }
  }

  for (const media of validation.media) {
    if (media.bytes) contentByPath.set(media.path, media.bytes);
  }

  const contentFiles = await Promise.all([...contentByPath.entries()].sort(([a], [b]) => a.localeCompare(b)).map(async ([path, bytes]) => builtFile(path, bytes)));
  const sealedFiles = await Promise.all([...sealedByPath.entries()].sort(([a], [b]) => a.localeCompare(b)).map(async ([path, bytes]) => builtFile(path, bytes, "sealed")));
  const judgesSha256 = await sealedJudgesSha256(validation.files);
  const hiddenCaseCount = validation.judges.filter((entry) => entry.sealed).reduce((sum, entry) => sum + entry.judge.cases.length, 0);
  const licenses = uniqueLicenses(validation.media, validation.licenses);
  const artifact: ArtifactManifest = {
    schema: "1",
    course: { id: project.id, slug: project.slug, title: project.title, langs: project.langs, difficulty: project.difficulty },
    version: project.version,
    shellVersion: SHELL_VERSION,
    entry: { mapId: project.start.mapId, spawn: project.start.spawn, spawnDirection: project.start.spawnDirection },
    files: contentFiles.map(({ path, sha256, size, mime }) => ({ path, sha256, size, mime, layer: "content" as const })),
    sealed: { judgesSha256, hiddenCaseCount },
    licenses,
    build: { tool: BUILDER_TOOL, toolVersion: BUILDER_VERSION, reproducible: true },
  };
  generatedFiles["artifact.json"] = canonicalJson(artifact);
  const draftSource: Record<string, string> = {};
  for (const [path, bytes] of contentByPath) {
    if (!isMediaPath(path)) draftSource[path] = new TextDecoder().decode(bytes);
  }
  for (const [path, text] of Object.entries(generatedFiles)) if (path !== "artifact.json") draftSource[path] = text;
  return {
    artifact,
    generatedFiles,
    mediaPlan: validation.media.map(({ mediaId, path, mime, size, sha256 }) => ({ mediaId, path, mime, size, sha256 })).sort((a, b) => a.path.localeCompare(b.path)),
    warnings: validation.warnings,
    contentFiles,
    sealedFiles,
    draftJson: canonicalJson(draftSource),
    validation,
  };
}

function uniqueLicenses(media: ResolvedMedia[], licenses: LicenseEntry[]): ArtifactManifest["licenses"] {
  const result = new Map<string, ArtifactManifest["licenses"][number]>();
  for (const item of media) {
    const license = item.license ?? licenses.find((candidate) => candidate.asset === item.mediaId || (candidate.pack && (item.pack === candidate.pack || item.mediaId.startsWith(`${candidate.pack}/`))));
    if (!license) continue;
    result.set(item.path, { asset: item.path, license: license.license, source: license.source });
  }
  return [...result.values()].sort((a, b) => a.asset.localeCompare(b.asset));
}

