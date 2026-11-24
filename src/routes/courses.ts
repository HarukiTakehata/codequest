import { Hono, type Context } from "hono";
import type { AppEnv } from "../context";
import { HttpError } from "../lib/http-error";
import { getCourseProvider, type CourseSummary } from "../lib/course-provider";
import { canViewCourse } from "../lib/course-access";
import { CLASSIC_COURSE_ENTRY, hasCourseContentStore, readCoursePack } from "../lib/course";
import { sha256Hex } from "../lib/crypto";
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
}

const TEXT_EXTENSIONS = new Set(["json", "svg", "txt", "md"]);
const MEDIA_MIMES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", gif: "image/gif", ogg: "audio/ogg", mp3: "audio/mpeg",
  wav: "audio/wav", woff2: "font/woff2",
};

const NON_CLASSIC_PATH = /^(?:project\.json|maps\/|tilesets\/|events\/|database\/|artifact\.json)/;
const CLASSIC_RESTRICTED_PATH = /^(?:classic\/(?:levels|dialogues)\/|challenges\/|judges\/)/;

function summaryOf(row: StoredCourse): CourseSummary {
  return {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary,
    langs: row.langs.split(",").filter(Boolean), difficulty: row.difficulty, version: row.version,
    kind: "classic",
  };
}

function mergeSummaries(provider: CourseSummary[], stored: CourseSummary[]): CourseSummary[] {
  const merged = new Map(provider.map((course) => [course.id, course]));
  for (const course of stored) merged.set(course.id, course);
  return [...merged.values()];
}

async function listStoredCourses(c: Context<AppEnv>): Promise<CourseSummary[]> {
  if (!hasCourseContentStore(c.env)) return [];
  const rows = await c.get("db").prepare("SELECT * FROM courses WHERE enabled = 1 ORDER BY updated_at DESC, id DESC").all<StoredCourse>();
  const viewer = c.get("user");
  return rows.results.filter((row) => canViewCourse(viewer, row.visible_classes)).map(summaryOf);
}

export async function storedCourse(c: Context<AppEnv>, id: string): Promise<StoredCourse | null> {
  if (!hasCourseContentStore(c.env)) return null;
  const row = await c.get("db").prepare("SELECT * FROM courses WHERE id = ?1 AND enabled = 1").bind(id).first<StoredCourse>();
  // 不可见课程与不存在课程同样返回 null，避免学生探测课程是否存在。
  if (!row || !canViewCourse(c.get("user"), row.visible_classes)) return null;
  return row;
}

function assertClassicPack(pack: Record<string, string>): void {
  if (pack[CLASSIC_COURSE_ENTRY] === undefined) {
    throw new HttpError(422, "INVALID_PACK", "课程包缺少 classic/course.json，请重新发布 classic 课程");
  }
  for (const path of Object.keys(pack)) {
    if (NON_CLASSIC_PATH.test(path)) {
      throw new HttpError(422, "INVALID_PACK", "课程包含 RPGJS 内容，main 发布线只接受 classic 课程包");
    }
  }
}

/** classic 课程正文直接读取上传包；不再依赖独立发布版本指针。 */
export async function readStoredSourcePack(c: Context<AppEnv>, row: StoredCourse): Promise<Record<string, string>> {
  const pack = await readCoursePack(c.env, row);
  assertClassicPack(pack);
  return pack;
}

function safePackagePath(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..") &&
    /^(?:classic\/(?:course\.json|levels\/[^/]+\.json|dialogues\/[^/]+\.json)|challenges\/[^/]+\.json|judges\/[^/]+\.json|licenses\/[^/]+\.json|media\/.+|sounds\/.+)$/.test(path);
}

function contentTypeOf(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  if (extension === "json") return "application/json; charset=utf-8";
  if (extension === "txt" || extension === "md") return "text/plain; charset=utf-8";
  return MEDIA_MIMES[extension] ?? "application/octet-stream";
}

function isTextPath(path: string): boolean {
  return TEXT_EXTENSIONS.has(path.split(".").at(-1)?.toLowerCase() ?? "");
}

interface StoredFile {
  content: string | ArrayBuffer;
  contentType: string;
  /** 由课程包 sha256 + 路径稳定生成，课程重发后自动变化。 */
  etag?: string;
}

async function storedFile(c: Context<AppEnv>, id: string, path: string): Promise<StoredFile | null> {
  const row = await storedCourse(c, id);
  if (!row) return null;
  // 关卡、对话、挑战与判题必须走带锁定/隐藏用例校验的 classic API。
  if (CLASSIC_RESTRICTED_PATH.test(path)) {
    throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 关卡内容请使用带锁定校验的 classic API");
  }
  const pack = await readStoredSourcePack(c, row);
  const content = pack[path];
  if (content === undefined) return null;
  const etag = `"${row.sha256}-${await sha256Hex(path)}"`;
  if (isTextPath(path)) return { content, contentType: contentTypeOf(path), etag };
  try {
    const normalized = content.startsWith("data:") ? content.slice(content.indexOf(",") + 1) : content;
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return {
      content: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      contentType: contentTypeOf(path),
      etag,
    };
  } catch {
    throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", `课程媒体损坏：${path}，该课程需重新发布`);
  }
}

/** Generic providers remain supported; the D1/R2 store is enabled by CQ_SEALED or CQ_CONTENT. */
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

/** classic 整包永远不直接下发，关卡内容只能通过 classic API 读取。 */
courseRoutes.get("/courses/:id/pack", async (c) => {
  const id = c.req.param("id");
  const provided = await getCourseProvider(c.env).pack(id);
  if (provided) {
    assertClassicPack(provided);
    throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 课程请使用 /courses/:id/classic 接口，不能读取整包");
  }
  const row = await storedCourse(c, id);
  if (!row) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  throw new HttpError(403, "CLASSIC_API_REQUIRED", "classic 课程请使用 /courses/:id/classic 接口，不能读取整包");
});

/** 单文件访问仅用于媒体等非锁定内容；路径白名单与 classic 包一致。 */
courseRoutes.get("/courses/:id/files/*", async (c) => {
  let path = c.req.path.split("/files/")[1] ?? "";
  try { path = decodeURIComponent(path); } catch { throw new HttpError(400, "INVALID_PATH", "非法文件路径"); }
  if (!safePackagePath(path)) throw new HttpError(400, "INVALID_PATH", "非法文件路径");
  const provided = await getCourseProvider(c.env).file(c.req.param("id"), path);
  const file: StoredFile | null = provided
    ? { content: provided.content, contentType: provided.contentType, etag: `"${await sha256Hex(provided.content)}"` }
    : await storedFile(c, c.req.param("id"), path);
  if (!file) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  c.header("Content-Type", file.contentType);
  // 鉴权私有缓存：允许浏览器保存并带 If-None-Match 重新验证，但不允许共享缓存。
  c.header("Cache-Control", "private, no-cache");
  if (file.etag) c.header("ETag", file.etag);
  // SVG 是可执行文档：即使来自教师上传，也必须以附件下载并在 sandbox CSP 下停用脚本/外部资源。
  if (file.contentType === "image/svg+xml") {
    c.header("Content-Security-Policy", "sandbox; default-src 'none'");
    c.header("Content-Disposition", "attachment");
  }
  const ifNoneMatch = c.req.header("If-None-Match");
  if (file.etag && ifNoneMatch?.split(",").some((tag) => tag.trim() === file.etag)) {
    return c.body(null, 304);
  }
  return c.body(file.content);
});
