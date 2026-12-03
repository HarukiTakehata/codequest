import { Hono, type Context } from "hono";
import type { AppEnv } from "../context";
import { sha256Hex } from "../lib/crypto";
import { HttpError } from "../lib/http-error";
import { getCourseProvider, type CourseSummary } from "../lib/course-provider";
import { canViewCourse } from "../lib/course-access";
import { requireUser } from "../middleware/identity";

export const courseRoutes = new Hono<AppEnv>();
courseRoutes.use("*", requireUser);

export interface StoredCourse {
  id: string;
  slug: string;
  title: string;
  summary: string;
  langs: string;
  difficulty: string;
  entry: string;
  version: number;
  pack_json: string | null;
  pack_key: string;
  bytes: number;
  sha256: string;
  enabled: number;
  visible_classes: string | null;
  current_version_id: string | null;
}

interface StoredVersion {
  id: string;
  course_id: string;
  status: "ready" | "published" | "failed";
  manifest_key: string;
}

interface ArtifactFile {
  path: string;
  sha256: string;
  size: number;
  mime: string;
  layer: "content";
}

interface ArtifactManifest {
  schema: "1";
  files: ArtifactFile[];
}

const TEXT_EXTENSIONS = new Set(["json", "tmx", "tsx", "svg", "txt", "md"]);
const MEDIA_MIMES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", gif: "image/gif", ogg: "audio/ogg", mp3: "audio/mpeg",
  wav: "audio/wav", woff2: "font/woff2",
};

function summaryOf(row: StoredCourse): CourseSummary {
  return {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary,
    langs: row.langs.split(",").filter(Boolean), difficulty: row.difficulty, version: row.version,
    kind: row.entry === "classic/course.json" ? "classic" : "rpgjs",
  };
}

function mergeSummaries(provider: CourseSummary[], stored: CourseSummary[]): CourseSummary[] {
  const merged = new Map(provider.map((course) => [course.id, course]));
  for (const course of stored) merged.set(course.id, course);
  return [...merged.values()];
}

async function listStoredCourses(c: Context<AppEnv>): Promise<CourseSummary[]> {
  if (!c.env.CQ_CONTENT) return [];
  const rows = await c.get("db").prepare("SELECT * FROM courses WHERE enabled = 1 ORDER BY updated_at DESC, id DESC").all<StoredCourse>();
  const viewer = c.get("user");
  return rows.results.filter((row) => canViewCourse(viewer, row.visible_classes)).map(summaryOf);
}

export async function storedCourse(c: Context<AppEnv>, id: string): Promise<StoredCourse | null> {
  if (!c.env.CQ_CONTENT) return null;
  const row = await c.get("db").prepare("SELECT * FROM courses WHERE id = ?1 AND enabled = 1").bind(id).first<StoredCourse>();
  // 不可见课程与不存在课程同样返回 null，避免学生探测课程是否存在。
  if (!row || !canViewCourse(c.get("user"), row.visible_classes)) return null;
  return row;
}

function parsePack(raw: string): Record<string, string> {
  let value: unknown;
  try { value = JSON.parse(raw) as unknown; }
  catch { throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包内容损坏或暂不可用"); }
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.values(value).every((entry) => typeof entry === "string")) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包内容损坏或暂不可用");
  }
  return value as Record<string, string>;
}

function assertCurrentFormat(pack: Record<string, string>): void {
  if (pack["course.json"] !== undefined || pack["start.txt"] !== undefined) {
    throw new HttpError(422, "LEGACY_FORMAT_REMOVED", "该课程需重新发布：旧 course.json/start.txt 格式已废除");
  }
  const classic = pack["classic/course.json"] !== undefined;
  const rpgjs = pack["project.json"] !== undefined;
  if (classic && rpgjs) throw new HttpError(422, "MIXED_COURSE_KIND", "classic 与 RPGJS 入口不能同时存在");
  if (!classic && !rpgjs) throw new HttpError(422, "INVALID_PACK", "课程包缺少 project.json 或 classic/course.json");
}

function assertPackAccessAllowed(pack: Record<string, string>): void {
  if (pack["classic/course.json"] !== undefined && pack["project.json"] === undefined) {
    throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 课程请使用 /courses/:id/classic 接口，不能读取整包");
  }
}

function publicPack(pack: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [path, content] of Object.entries(pack)) {
    if (path === "sealed" || path.startsWith("sealed/")) continue;
    if (/^challenges\/[^/]+\.json$/.test(path)) {
      try {
        const challenge = JSON.parse(content) as Record<string, unknown>;
        delete challenge.token;
        result[path] = JSON.stringify(challenge);
      } catch {
        throw new HttpError(422, "INVALID_PACK", `挑战文件损坏：${path}，该课程需重新发布`);
      }
    } else result[path] = content;
  }
  return result;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function isTextPath(path: string): boolean {
  return TEXT_EXTENSIONS.has(path.split(".").at(-1)?.toLowerCase() ?? "");
}

async function readContentObject(env: AppEnv["Bindings"], key: string): Promise<R2ObjectBody> {
  if (!env.CQ_CONTENT) throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_CONTENT R2 绑定未配置");
  let object: R2ObjectBody | null;
  try { object = await env.CQ_CONTENT.get(key); }
  catch { throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程内容存储暂不可用，请稍后重试"); }
  if (!object) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程内容对象缺失，该课程需重新发布");
  return object;
}

async function readPublishedPack(c: Context<AppEnv>, row: StoredCourse, version: StoredVersion): Promise<Record<string, string>> {
  const manifestObject = await readContentObject(c.env, version.manifest_key);
  const manifestText = await manifestObject.text();
  if (new TextEncoder().encode(manifestText).byteLength !== row.bytes || await sha256Hex(manifestText) !== row.sha256) {
    throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程清单完整性校验失败，该课程需重新发布");
  }
  let manifest: ArtifactManifest;
  try { manifest = JSON.parse(manifestText) as ArtifactManifest; }
  catch { throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程清单损坏，该课程需重新发布"); }
  if (manifest?.schema !== "1" || !Array.isArray(manifest.files)) {
    throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程清单格式无效，该课程需重新发布");
  }
  const pack: Record<string, string> = { "artifact.json": manifestText };
  for (const file of manifest.files) {
    if (!file || typeof file.path !== "string" || typeof file.sha256 !== "string" || !Number.isInteger(file.size) || file.size < 0) {
      throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "课程清单包含损坏文件记录，该课程需重新发布");
    }
    if (file.layer !== "content" || file.path === "sealed" || file.path.startsWith("sealed/")) continue;
    const object = await readContentObject(c.env, `blob/${file.sha256}`);
    if (object.size !== file.size) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", `课程文件大小不符：${file.path}，该课程需重新发布`);
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (await sha256Hex(bytes) !== file.sha256) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", `课程文件哈希不符：${file.path}，该课程需重新发布`);
    pack[file.path] = isTextPath(file.path) ? new TextDecoder().decode(bytes) : bytesToBase64(bytes);
  }
  assertCurrentFormat(pack);
  return pack;
}

async function readUploadedPack(c: Context<AppEnv>, row: StoredCourse): Promise<Record<string, string>> {
  let raw: string;
  if (c.env.CQ_SEALED) {
    let object: R2ObjectBody | null;
    try { object = await c.env.CQ_SEALED.get(row.pack_key); }
    catch { throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包存储暂不可用，请稍后重试"); }
    if (!object) throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包对象缺失，该课程需重新发布");
    raw = await object.text();
  } else if (row.pack_json !== null) raw = row.pack_json;
  else throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包存储未配置或内容缺失，该课程需重新发布");
  if (new TextEncoder().encode(raw).byteLength !== row.bytes || await sha256Hex(raw) !== row.sha256) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包完整性校验失败，该课程需重新发布");
  }
  const pack = parsePack(raw);
  assertCurrentFormat(pack);
  return pack;
}

export async function readStoredSourcePack(c: Context<AppEnv>, row: StoredCourse): Promise<Record<string, string>> {
  if (row.current_version_id) {
    const version = await c.get("db").prepare("SELECT id, course_id, status, manifest_key FROM course_versions WHERE id = ?1")
      .bind(row.current_version_id).first<StoredVersion>();
    if (version?.status === "published" && version.course_id === row.id && row.pack_key === version.manifest_key) {
      return readPublishedPack(c, row, version);
    }
  }
  return readUploadedPack(c, row);
}

async function readStoredPack(c: Context<AppEnv>, row: StoredCourse): Promise<Record<string, string>> {
  return publicPack(await readStoredSourcePack(c, row));
}

function safePackagePath(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..") &&
    /^(?:project\.json|classic\/(?:course\.json|levels\/[^/]+\.json|dialogues\/[^/]+\.json)|maps\/[^/]+\.tmx|tilesets\/[^/]+\.tsx|media\/.+|sounds\/.+|events\/[^/]+\.json|database\/[^/]+\.json|challenges\/[^/]+\.json|judges\/[^/]+\.json|licenses\/[^/]+\.json|artifact\.json)$/.test(path);
}

function contentTypeOf(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  if (extension === "tmx" || extension === "tsx") return "application/xml; charset=utf-8";
  if (extension === "json") return "application/json; charset=utf-8";
  if (extension === "txt" || extension === "md") return "text/plain; charset=utf-8";
  return MEDIA_MIMES[extension] ?? "application/octet-stream";
}

async function storedFile(c: Context<AppEnv>, id: string, path: string): Promise<{ content: string | ArrayBuffer; contentType: string } | null> {
  const row = await storedCourse(c, id);
  if (!row) return null;
  if (row.entry === "classic/course.json" && /^(?:classic\/(?:levels|dialogues)\/|challenges\/|judges\/)/.test(path)) {
    throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 关卡内容请使用带锁定校验的 classic API");
  }
  const pack = await readStoredPack(c, row);
  const content = pack[path];
  if (content === undefined) return null;
  if (isTextPath(path)) return { content, contentType: contentTypeOf(path) };
  try {
    const normalized = content.startsWith("data:") ? content.slice(content.indexOf(",") + 1) : content;
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return { content: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), contentType: contentTypeOf(path) };
  } catch {
    throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", `课程媒体损坏：${path}，该课程需重新发布`);
  }
}

/** Generic providers remain supported; the D1/R2 artifact store is enabled by CQ_CONTENT. */
courseRoutes.get("/courses", async (c) => {
  const [provided, stored] = await Promise.all([getCourseProvider(c.env).list(), listStoredCourses(c)]);
  return c.json({ courses: mergeSummaries(provided, stored) });
});

courseRoutes.get("/courses/:id", async (c) => {
  const [provided, stored] = await Promise.all([getCourseProvider(c.env).get(c.req.param("id")), storedCourse(c, c.req.param("id"))]);
  const course = stored ?? provided;
  if (!course) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  return c.json({ course });
});

/** Return the current project.json/TMX/TSX/media package; sealed data never crosses this route. */
courseRoutes.get("/courses/:id/pack", async (c) => {
  const id = c.req.param("id");
  const provided = await getCourseProvider(c.env).pack(id);
  if (provided) {
    assertCurrentFormat(provided);
    assertPackAccessAllowed(provided);
    c.header("Cache-Control", "private, no-store");
    return c.json({ pack: publicPack(provided) });
  }
  const row = await storedCourse(c, id);
  if (!row) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  if (row.entry === "classic/course.json") {
    throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 课程请使用 /courses/:id/classic 接口，不能读取整包");
  }
  const pack = await readStoredPack(c, row);
  c.header("Cache-Control", "private, no-store");
  return c.json({ pack });
});

/** Single-file access uses the same package snapshot and path whitelist as the pack endpoint. */
courseRoutes.get("/courses/:id/files/*", async (c) => {
  let path = c.req.path.split("/files/")[1] ?? "";
  try { path = decodeURIComponent(path); } catch { throw new HttpError(400, "INVALID_PATH", "非法文件路径"); }
  if (!safePackagePath(path)) throw new HttpError(400, "INVALID_PATH", "非法文件路径");
  const provided = await getCourseProvider(c.env).file(c.req.param("id"), path);
  const file = provided ?? await storedFile(c, c.req.param("id"), path);
  if (!file) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  c.header("Content-Type", file.contentType);
  c.header("Cache-Control", "private, no-store");
  return c.body(file.content);
});
