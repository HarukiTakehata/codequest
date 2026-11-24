import type { Database, DbStatement } from "../db";
import type { ClassicChallengeJson, ClassicCourseJson } from "./classic/format";
import { sha256Hex } from "./crypto";
import { newId } from "./ids";
import { nowIso } from "./time";
import type { CourseRow, Env } from "../types";
import { HttpError } from "./http-error";
import { assertValidClassicPack } from "./classic/validate";
import { getCachedCoursePack, rememberCoursePack } from "./course-cache";

export type CoursePack = Record<string, string>;

export const CLASSIC_COURSE_ENTRY = "classic/course.json";

/** classic 课程包只暴露 classic 课程元数据；RPGJS 的 project.json 元数据不再参与上传。 */
export type CoursePackMeta = Pick<
  ClassicCourseJson, "id" | "slug" | "title" | "summary" | "langs" | "difficulty" | "version"
>;

export interface ValidatedPack {
  kind: "classic";
  meta: CoursePackMeta;
  challenges: ClassicChallengeJson[];
}

const RPGJS_PACK_PATHS = /^(?:project\.json|maps\/|tilesets\/|events\/|database\/|artifact\.json)/;
const LEGACY_PACK_PATHS = new Set(["course.json", "start.txt"]);

function assertSafePackPath(path: string): void {
  const segments = path.split("/");
  if (path.startsWith("/") || segments.includes("..") || path.includes("\\")) {
    throw new HttpError(400, "INVALID_PACK_PATH", `非法课程包路径: ${path}`);
  }
}

/** 发布线只接受 classic/course.json 入口；RPGJS 包与旧 course.json/start.txt 一律拒绝。 */
export function validatePack(pack: CoursePack): ValidatedPack {
  for (const path of Object.keys(pack)) assertSafePackPath(path);
  if (pack[CLASSIC_COURSE_ENTRY] === undefined) {
    throw new HttpError(400, "INVALID_PACK", "缺少 classic/course.json；发布线只接受 classic 按关课程包");
  }
  for (const path of Object.keys(pack)) {
    if (LEGACY_PACK_PATHS.has(path) || RPGJS_PACK_PATHS.test(path)) {
      throw new HttpError(422, "INVALID_PACK", `classic 课程包不得包含 ${path}；RPGJS 课程已移到 dev 分支`);
    }
  }
  const validated = assertValidClassicPack(pack);
  return { kind: "classic", meta: validated.course, challenges: validated.challenges };
}

export function packBytes(pack: CoursePack): number {
  return new TextEncoder().encode(JSON.stringify(pack)).length;
}

// 当前上传 API 的统一限制；R2 主存储不再受 D1 单行上限约束。
export const MAX_COURSE_PACK_BYTES = 1_500_000;

export function assertCoursePackSize(pack: CoursePack): void {
  if (packBytes(pack) > MAX_COURSE_PACK_BYTES) {
    throw new HttpError(413, "PACK_TOO_LARGE", "课程包编码后不能超过 1.5 MB");
  }
}

export interface PreparedCoursePackWrite {
  row: CourseRow;
  statement: DbStatement;
  cleanup: () => Promise<void>;
}

class CoursePackVersionConflict extends Error {}

function isCoursePackConflict(error: unknown): boolean {
  return error instanceof CoursePackVersionConflict ||
    /UNIQUE constraint failed:\s*courses\.(?:id|slug)/i.test(error instanceof Error ? error.message : String(error));
}

/**
 * 课程正文存储是否可用。判断必须与 prepareCoursePackWrite/readCoursePack 实际使用的绑定一致：
 * - 配置 CQ_SEALED 时整包写入/读取 CQ_SEALED（当前也承载密封判题，仅服务端路由可达）；
 * - 只配置 CQ_CONTENT 时正文回退 D1 pack_json，CQ_CONTENT 作为学习端启用标志；
 * - 两者都未配置时只保留本地 D1 回退用于测试，不开放学习端目录。
 * 把密封判题与公开正文完整拆到两个桶属于后续 P8/P10 事项；在拆分前整包同桶存储，
 * 因此学习端开关必须同时接受 CQ_SEALED，否则“只配 CQ_SEALED”的上传会发布成功却不可见。
 */
export function hasCourseContentStore(env: Env): boolean {
  return Boolean(env.CQ_SEALED || env.CQ_CONTENT);
}

/** 暂存课程包正文并准备带版本 CAS 的 D1 元数据语句，供上传与初始化共用。
 * 配置 CQ_SEALED 时，整包写入 CQ_SEALED（服务端专用，无客户端读路由）；未配置时回退 D1 pack_json（本地测试路径）。 */
export async function prepareCoursePackWrite(
  env: Env, db: Database, pack: CoursePack, adminId: string,
  existing: CourseRow | null, courseId = newId("crs"),
): Promise<PreparedCoursePackWrite> {
  assertCoursePackSize(pack);
  const { meta } = validatePack(pack);
  if (existing && existing.id !== meta.id) {
    throw new HttpError(409, "COURSE_KIND_CHANGED", "classic 课程 id 必须保持稳定，请使用新的课程 id/slug");
  }
  const now = nowIso();
  const packJson = JSON.stringify(pack);
  const bytes = new TextEncoder().encode(packJson).length;
  const sha256 = await sha256Hex(packJson);
  const expectedVersion = existing?.version ?? 0;
  const useR2 = Boolean(env.CQ_SEALED);
  const row: CourseRow = {
    id: existing?.id ?? courseId,
    slug: meta.slug, title: meta.title, summary: meta.summary,
    langs: meta.langs.join(","), difficulty: meta.difficulty, entry: CLASSIC_COURSE_ENTRY,
    version: expectedVersion + 1,
    pack_json: useR2 ? null : packJson,
    // 尝试唯一 key：并发失败方只能清理自己的对象，不能覆盖或删除获胜方正文。
    pack_key: `courses/${existing?.id ?? courseId}/${expectedVersion + 1}/${newId("upl")}.json`,
    bytes, sha256,
    enabled: 1, visible_classes: existing?.visible_classes ?? null, created_by: adminId, created_at: existing?.created_at ?? now, updated_at: now,
  };
  let staged = false;
  if (useR2) {
    try {
      await env.CQ_SEALED!.put(row.pack_key, packJson, {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { sha256: row.sha256, course_id: row.id },
      });
      staged = true;
    } catch {
      throw new HttpError(503, "COURSE_PACK_WRITE_FAILED", "课程包存储写入失败，请稍后重试");
    }
  }
  const statement = db.prepare(`INSERT INTO courses
    (id, slug, title, summary, langs, difficulty, entry, version, pack_json, pack_key, bytes, sha256, enabled, created_by, created_at, updated_at)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, summary=excluded.summary, langs=excluded.langs,
      difficulty=excluded.difficulty, entry=excluded.entry, version=excluded.version,
      pack_json=excluded.pack_json, pack_key=excluded.pack_key, bytes=excluded.bytes,
      sha256=excluded.sha256, enabled=1, updated_at=excluded.updated_at
    WHERE courses.version = ?17`)
    .bind(row.id, row.slug, row.title, row.summary, row.langs, row.difficulty, row.entry,
      row.version, row.pack_json, row.pack_key, row.bytes, row.sha256, row.enabled,
      row.created_by, row.created_at, row.updated_at, expectedVersion);
  return {
    row,
    statement,
    cleanup: async () => {
      if (staged) await env.CQ_SEALED?.delete(row.pack_key).catch(() => undefined);
    },
  };
}

/** 尽力删除旧正文对象；配置切换后旧对象可能位于任一正文桶。失败留给离线 GC，不影响已提交的新版本。 */
async function deleteStoredPack(env: Env, key: string): Promise<void> {
  try {
    const tasks: Promise<unknown>[] = [];
    if (env.CQ_CONTENT) tasks.push(env.CQ_CONTENT.delete(key));
    if (env.CQ_SEALED) tasks.push(env.CQ_SEALED.delete(key));
    await Promise.allSettled(tasks);
  } catch {
    // 旧对象清理失败不能把已提交的新版本误判为失败；后续由离线 GC 处理。
  }
}

export async function saveCoursePack(
  env: Env, db: Database, pack: CoursePack, adminId: string,
  additionalStatements?: (row: CourseRow) => DbStatement[],
  authorizeExisting?: (existing: CourseRow) => void,
): Promise<CourseRow> {
  const initial = validatePack(pack);
  const courseId = initial.meta.id;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { meta } = validatePack(pack);
    const existing = await db.prepare("SELECT * FROM courses WHERE slug = ?1").bind(meta.slug).first<CourseRow>();
    // 每次 CAS 重试都重新校验归属，避免并发首次发布时绕过路由层预检覆盖他人课程。
    if (existing) authorizeExisting?.(existing);
    const prepared = await prepareCoursePackWrite(env, db, pack, adminId, existing, courseId);
    try {
      const results = await db.batch([prepared.statement, ...(additionalStatements?.(prepared.row) ?? [])]);
      if (results[0]!.changes !== 1) throw new CoursePackVersionConflict();
      // 版本 CAS 成功后旧 key 不再被任何行引用；此处清理，避免每次发布累积整包对象。
      if (existing && existing.pack_key !== prepared.row.pack_key) {
        await deleteStoredPack(env, existing.pack_key);
      }
      return prepared.row;
    } catch (error) {
      await prepared.cleanup();
      if (isCoursePackConflict(error) && attempt < 2) continue;
      if (isCoursePackConflict(error)) throw new HttpError(409, "COURSE_VERSION_CONFLICT", "课程版本冲突，请重试");
      throw error;
    }
  }
  throw new HttpError(409, "COURSE_VERSION_CONFLICT", "课程版本冲突，请重试");
}

function parseStoredPack(raw: string): CoursePack {
  try {
    const pack = JSON.parse(raw) as unknown;
    if (!pack || typeof pack !== "object" || Array.isArray(pack)) throw new Error("invalid pack");
    if (!Object.values(pack).every((value) => typeof value === "string")) throw new Error("invalid pack value");
    return pack as CoursePack;
  } catch {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包内容损坏或暂不可用");
  }
}

async function verifiedStoredPack(
  raw: string, row: Pick<CourseRow, "bytes" | "sha256">,
): Promise<CoursePack> {
  if (new TextEncoder().encode(raw).length !== row.bytes || await sha256Hex(raw) !== row.sha256) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包完整性校验失败");
  }
  return parseStoredPack(raw);
}

/** 配置 CQ_SEALED 时从 R2 读取整包（服务端专用）；未配置时只读 D1 本地正文。 */
export async function readCoursePack(
  env: Env, row: Pick<CourseRow, "pack_key" | "pack_json" | "bytes" | "sha256">,
): Promise<CoursePack> {
  // 键含 sha256：同一 pack_key 被替换后也不会命中旧内容。
  const cached = getCachedCoursePack(row.pack_key, row.sha256);
  if (cached) return cached;
  if (env.CQ_SEALED) {
    let object: R2ObjectBody | null;
    try {
      object = await env.CQ_SEALED.get(row.pack_key);
    } catch {
      throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包存储暂不可用，请稍后重试");
    }
    if (!object) throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包对象缺失");
    let raw: string;
    try {
      raw = await object.text();
    } catch {
      throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包读取失败，请稍后重试");
    }
    if (new TextEncoder().encode(raw).length !== row.bytes || await sha256Hex(raw) !== row.sha256) {
      throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包完整性校验失败");
    }
    const pack = parseStoredPack(raw);
    rememberCoursePack(row.pack_key, row.sha256, row.bytes, pack);
    return pack;
  }
  if (row.pack_json === null) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包存储未配置或内容缺失");
  }
  const pack = await verifiedStoredPack(row.pack_json, row);
  rememberCoursePack(row.pack_key, row.sha256, row.bytes, pack);
  return pack;
}

export function publicCourse(row: CourseRow) {
  return {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary,
    langs: row.langs.split(",").filter(Boolean), difficulty: row.difficulty,
    version: row.version, bytes: row.bytes, sha256: row.sha256,
    kind: "classic" as const,
  };
}
