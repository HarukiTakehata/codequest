import { HttpError } from "../http-error";

export type EditorFileTree = Record<string, string>;

export interface StructuredEditorBundle {
  project: unknown;
  maps?: Record<string, unknown>;
  tilesets?: Record<string, unknown>;
  files?: EditorFileTree;
}

export interface NormalizedEditorBundle {
  files: EditorFileTree;
  project?: unknown;
  maps?: Record<string, unknown>;
  tilesets?: Record<string, unknown>;
}

const SAFE_PATH = /^[a-z0-9][a-z0-9._/-]*$/;
const MEDIA_MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  woff2: "font/woff2",
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isSafeEditorPath(path: string): boolean {
  return path.length > 0 && path.length <= 240 && SAFE_PATH.test(path) &&
    !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..") &&
    !path.split("/").some((part) => part.length === 0 || part === ".");
}

export function assertSafeEditorPath(path: string): void {
  if (!isSafeEditorPath(path)) throw new HttpError(422, "E_PATH_UNSAFE", `非法工程路径: ${path}`);
}

export function normalizeEditorBundle(value: unknown): NormalizedEditorBundle {
  if (!isRecord(value)) throw new HttpError(400, "INVALID_REQUEST", "files 必须是工程文件树或 EditorBundle 对象");
  const structured = "project" in value;
  const rawFiles = structured ? value.files : value;
  if (!isRecord(rawFiles)) throw new HttpError(400, "INVALID_REQUEST", "files 必须是路径到文本内容的 Record");
  const files: EditorFileTree = {};
  for (const [path, content] of Object.entries(rawFiles)) {
    if (typeof content !== "string") throw new HttpError(400, "INVALID_REQUEST", `工程文件 ${path} 的内容必须是字符串`);
    files[path] = content;
  }
  if (!structured) return { files };
  const maps = value.maps;
  const tilesets = value.tilesets;
  if (maps !== undefined && !isRecord(maps)) throw new HttpError(400, "INVALID_REQUEST", "maps 必须是按 id 索引的对象");
  if (tilesets !== undefined && !isRecord(tilesets)) throw new HttpError(400, "INVALID_REQUEST", "tilesets 必须是按 id 索引的对象");
  return {
    files,
    project: value.project,
    ...(maps ? { maps: maps as Record<string, unknown> } : {}),
    ...(tilesets ? { tilesets: tilesets as Record<string, unknown> } : {}),
  };
}

export function mimeForPath(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  if (path.endsWith(".tmx")) return "application/xml";
  if (path.endsWith(".tsx")) return "application/xml";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".txt") || path.endsWith(".md")) return "text/plain; charset=utf-8";
  return MEDIA_MIMES[extension] ?? "application/octet-stream";
}

export function extensionForMime(mime: string): string {
  const entry = Object.entries(MEDIA_MIMES).find(([, candidate]) => candidate === mime);
  return entry?.[0] ?? "";
}

export function isMediaPath(path: string): boolean {
  return path.startsWith("media/") || path.startsWith("sounds/");
}

export function mediaIdFromPath(path: string): string {
  return path.replace(/^(?:media|sounds)\//, "").replace(/\.(?:png|jpe?g|webp|svg|gif|ogg|mp3|wav|woff2)$/i, "");
}

export function decodeBase64(value: string): Uint8Array {
  const normalized = value.includes(",") && value.startsWith("data:") ? value.slice(value.indexOf(",") + 1) : value;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    throw new HttpError(400, "INVALID_REQUEST", "bytesBase64 不是合法 base64");
  }
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    throw new HttpError(400, "INVALID_REQUEST", "bytesBase64 不是合法 base64");
  }
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
