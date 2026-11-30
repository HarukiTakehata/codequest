import { EDITOR_API_BASE } from "../api";
import { pathOf, replacePatch, type Patch } from "./history";
import { getEvents } from "./project";
import type { AssetKind, EditorBundle, LicenseEntry, MediaAsset, MediaIndex, MediaPack } from "./types";

export type { AssetKind } from "./types";
export const ASSET_KINDS: AssetKind[] = ["tile", "tilesheet", "ui", "audio", "font"];

export interface CourseMediaReference {
  mediaId: string;
  path: string;
  sha256: string;
  url?: string;
}

const assetShaByPath = new Map<string, string>();
const courseMediaUrlBySha = new Map<string, string>();

/** Bind the current course's authenticated media URLs to index paths by content hash. */
export function registerCourseMedia(courseId: string, media: CourseMediaReference[]): void {
  courseMediaUrlBySha.clear();
  for (const item of media) {
    const url = item.url ?? `${EDITOR_API_BASE}/courses/${encodeURIComponent(courseId)}/media/${encodeURIComponent(item.sha256)}`;
    courseMediaUrlBySha.set(item.sha256, url);
  }
}

export function parseMediaIndex(text: string): MediaIndex {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("media index must be an object");
  const index = value as Partial<MediaIndex>;
  if (index.version !== 1 || !Array.isArray(index.packs) || !Array.isArray(index.assets)) {
    throw new Error("unsupported media index version");
  }
  return index as MediaIndex;
}

export interface MediaQuery {
  query?: string;
  packId?: string;
  kind?: AssetKind | "all";
  offset?: number;
  limit?: number;
}

/** Derived pack/kind cache: the index text is fetched once; slices are plain views of that cache. */
export interface MediaCache {
  byPackKind: Map<string, MediaAsset[]>;
  bySheet: Map<string, MediaAsset[]>;
  byId: Map<string, MediaAsset>;
  byPath: Map<string, MediaAsset>;
  packs: Map<string, MediaPack>;
}

export function buildMediaCache(index: MediaIndex): MediaCache {
  const byPackKind = new Map<string, MediaAsset[]>();
  const bySheet = new Map<string, MediaAsset[]>();
  for (const asset of index.assets) {
    assetShaByPath.set(asset.path, asset.sha256);
    const key = `${asset.pack}|${asset.kind}`;
    const bucket = byPackKind.get(key);
    if (bucket) bucket.push(asset);
    else byPackKind.set(key, [asset]);
    if (asset.atlas && asset.kind !== "tilesheet") {
      const slices = bySheet.get(asset.atlas.sheet) ?? [];
      slices.push(asset);
      bySheet.set(asset.atlas.sheet, slices);
    }
  }
  return {
    byPackKind,
    bySheet,
    byId: new Map(index.assets.map((asset) => [asset.id, asset])),
    byPath: new Map(index.assets.map((asset) => [asset.path, asset])),
    packs: new Map(index.packs.map((pack) => [pack.id, pack])),
  };
}

export function sliceAssets(cache: MediaCache, options: MediaQuery = {}): { items: MediaAsset[]; total: number } {
  const { query = "", packId, kind = "all", offset = 0, limit = 48 } = options;
  const normalized = query.trim().toLowerCase();
  const candidates: MediaAsset[] = [];
  if (packId && kind !== "all") candidates.push(...(cache.byPackKind.get(`${packId}|${kind}`) ?? []));
  else if (packId) {
    for (const [key, bucket] of cache.byPackKind) if (key.startsWith(`${packId}|`)) candidates.push(...bucket);
  } else if (kind !== "all") {
    for (const [key, bucket] of cache.byPackKind) if (key.endsWith(`|${kind}`)) candidates.push(...bucket);
  } else {
    for (const bucket of cache.byPackKind.values()) candidates.push(...bucket);
    // 图块集的切片不注册成独立图块，「全部」必须同时列出表本身，否则它无法被选中导入。
    for (const bucket of cache.bySheet.values()) candidates.push(...bucket);
  }
  const matched = normalized ? candidates.filter((asset) => {
    const packName = cache.packs.get(asset.pack)?.name ?? "";
    return [asset.id, asset.path, packName, asset.pack, ...asset.tags].some((value) => value.toLowerCase().includes(normalized));
  }) : candidates;
  matched.sort((left, right) => left.id.localeCompare(right.id));
  return { items: matched.slice(offset, offset + limit), total: matched.length };
}

export function unsafeAssetPath(path: string): boolean {
  return path.startsWith("/") || path.includes("\\") || path.includes("..") || /[^a-z0-9._/\-]/.test(path);
}

export type LicenseMissing = "license" | "author" | "source";
export interface LicenseBlock { code: "unknown" | "attribution"; missing: LicenseMissing[] }

const FREE_LICENSE = /^(?:cc0\b|cc0-1(?:\.0)?\b|public[-_\s]?domain\b|pd\b)/i;
const ATTRIBUTION_LICENSE = /^(?:cc[-_\s]?by|mit\b|apache|gpl|lgpl|bsd|mpl)/i;

function parsedLicenses(bundle: EditorBundle): Array<Partial<LicenseEntry>> {
  return Object.entries(bundle.files)
    .filter(([path]) => path.startsWith("licenses/") && path.endsWith(".json"))
    .map(([, text]) => {
      try { return JSON.parse(text) as Partial<LicenseEntry>; }
      catch { return {}; }
    });
}

/**
 * CC0/public-domain needs no prior registration. Only an unrecognised license or a
 * license that requires attribution with missing author/source blocks an asset.
 */
export function licenseProblemDetail(asset: MediaAsset, bundle: EditorBundle, pack?: MediaPack): LicenseBlock | null {
  const license = asset.license?.trim() || pack?.license?.trim() || "";
  if (!license) return { code: "unknown", missing: ["license"] };
  if (FREE_LICENSE.test(license)) return null;
  if (!ATTRIBUTION_LICENSE.test(license)) return { code: "unknown", missing: ["license"] };
  const entry = parsedLicenses(bundle).find((item) => item.asset === asset.id || item.pack === asset.pack || (pack && item.pack === pack.id));
  const missing: LicenseMissing[] = [];
  if (!entry?.author) missing.push("author");
  if (!entry?.source) missing.push("source");
  return missing.length ? { code: "attribution", missing } : null;
}

export function licenseProblem(asset: MediaAsset, bundle: EditorBundle, pack?: MediaPack): LicenseBlock["code"] | null {
  return licenseProblemDetail(asset, bundle, pack)?.code ?? null;
}

function licenseId(value: string): string {
  return `lic-${value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56)}`;
}

/**
 * Build (never overwrite) the licenses/<pack>.json registration from index metadata.
 * `homepage` is carried in `source`/`evidence`: the backend license schema is strict.
 */
export function licenseRegistration(
  asset: MediaAsset, bundle: EditorBundle, pack: MediaPack | undefined, now = new Date().toISOString(),
): { id: string; path: string; entry: LicenseEntry; patch: Patch } | null {
  if (licenseProblemDetail(asset, bundle, pack)) return null;
  const existing = parsedLicenses(bundle).find((item) => item.asset === asset.id || item.pack === asset.pack || (pack && item.pack === pack.id));
  if (existing) return null;
  const license = asset.license?.trim() || pack?.license?.trim() || "";
  const source = pack?.homepage?.trim() || pack?.source?.trim() || `assets/media-index.json#packs/${pack?.id ?? asset.pack}`;
  const author = pack?.source?.trim() || pack?.name?.trim() || asset.pack;
  const id = licenseId(pack?.id ?? asset.id);
  const path = `licenses/${id}.json`;
  if (bundle.files[path]) return null;
  const entry: LicenseEntry = {
    schemaVersion: 1, id, pack: pack?.id ?? asset.pack, license, author, source,
    evidence: pack?.homepage?.trim() || `assets/media-index.json#packs/${pack?.id ?? asset.pack}`,
    registeredAt: now,
  };
  return { id, path, entry, patch: replacePatch(bundle, pathOf("files", path), JSON.stringify(entry, null, 2)) };
}

export function isImageAsset(asset: MediaAsset): boolean {
  return asset.mime.startsWith("image/") && Boolean(asset.path) && ["tile", "tilesheet", "ui"].includes(asset.kind);
}

/** True when the asset's own image is the shared sheet, not an independent PNG. */
export function isSheetAsset(asset: MediaAsset, media: MediaCache): boolean {
  return asset.kind === "tilesheet" || media.bySheet.has(asset.path);
}

/**
 * Every indexed slice has its own PNG: render it directly instead of clipping the sheet.
 * Returns null for a tilesheet, a synthetic `#N` slice (no index entry / no own PNG),
 * or a non-image asset; those are the only cases that may fall back to atlas clipping.
 */
export function preferredSliceImage(asset: MediaAsset, media: MediaCache, base: string): string | null {
  if (!isImageAsset(asset) || isSheetAsset(asset, media)) return null;
  // Defensive: an asset pointing back at its own sheet is not an independent PNG.
  if (asset.atlas && media.byPath.get(asset.atlas.sheet)?.path === asset.path) return null;
  return mediaUrl(asset.path, base);
}

/**
 * CSS background clipping for the rare case with no independent PNG (the sheet itself
 * or a synthesized slice). width/height must be the exact size of the element carrying
 * the style: the sheet is scaled by width/atlas.w and height/atlas.h, so clipping a
 * text-sized button would shift the slice. Callers use 42×42 cards and 36×36 swatches.
 */
export function atlasThumbStyle(
  asset: MediaAsset, media: MediaCache, base: string, width = 42, height = width,
): Record<string, string> | null {
  const atlas = asset.atlas;
  if (!atlas || !isImageAsset(asset) || atlas.w <= 0 || atlas.h <= 0) return null;
  const sheet = media.byPath.get(atlas.sheet);
  if (!sheet?.width || !sheet.height) return null;
  const scaleX = width / atlas.w;
  const scaleY = height / atlas.h;
  return {
    backgroundImage: `url("${mediaUrl(atlas.sheet, base)}")`,
    backgroundSize: `${sheet.width * scaleX}px ${sheet.height * scaleY}px`,
    backgroundPosition: `${-atlas.x * scaleX}px ${-atlas.y * scaleY}px`,
    backgroundRepeat: "no-repeat",
  };
}

export function referencedMediaIds(bundle: EditorBundle): Array<{ id: string; path: string }> {
  const refs: Array<{ id: string; path: string }> = [];
  for (const [id, tileset] of Object.entries(bundle.tilesets)) {
    if (tileset.imageMediaId) refs.push({ id: tileset.imageMediaId, path: `tilesets/${id}.tsx → imageMediaId` });
  }
  for (const event of getEvents(bundle)) {
    for (const block of event.blocks) {
      const value = block as unknown as Record<string, unknown>;
      if ((block.type === "bgm" || block.type === "sfx") && typeof value.mediaId === "string" && value.mediaId) {
        refs.push({ id: value.mediaId, path: `events/${event.id}.json → blocks[${event.blocks.indexOf(block)}].mediaId` });
      }
    }
  }
  return refs;
}

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

function resolveMediaUrl(path: string, base: string): string {
  if (ABSOLUTE_URL.test(path) || path.startsWith("//")) return path;
  const resolvedBase = base || (typeof document !== "undefined" ? document.baseURI : typeof location !== "undefined" ? location.href : "");
  if (ABSOLUTE_URL.test(resolvedBase) || resolvedBase.startsWith("//")) return new URL(path, resolvedBase).href;
  // Relative base (SSR/tests): keep the URL relative instead of inventing a host.
  const prefix = resolvedBase.includes("/") ? resolvedBase.slice(0, resolvedBase.lastIndexOf("/") + 1) : "";
  return `${prefix}${path}`;
}

export function mediaUrl(path: string, base: string): string {
  const pathSha = /^media\/([a-f0-9]{64})\./.exec(path)?.[1];
  const sha = assetShaByPath.get(path) ?? pathSha;
  const courseUrl = sha ? courseMediaUrlBySha.get(sha) : undefined;
  return resolveMediaUrl(courseUrl ?? path.replace(/^assets\//, ""), base);
}
