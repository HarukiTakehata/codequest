import type { Database, DbStatement } from "../db";
import {
  challengeSchema, judgeSchema, licenseSchema, projectSchema,
  type ChallengeJson, type JudgeJson, type LicenseEntry, type ProjectJson,
} from "./course-format";
import type { ClassicChallengeJson } from "./classic/format";
import { sha256Hex } from "./crypto";
import { newId } from "./ids";
import { nowIso } from "./time";
import type { CourseRow, Env } from "../types";
import { HttpError } from "./http-error";
import { isMediaPath, mediaIdFromPath } from "./editor/bundle";
import { assertValidClassicPack, type ValidatedClassicPack } from "./classic/validate";

export type CoursePack = Record<string, string>;

export type CoursePackMeta = Pick<ProjectJson, "id" | "slug" | "title" | "summary" | "langs" | "difficulty" | "version"> & {
  start?: ProjectJson["start"];
};

export interface ValidatedPack {
  kind: "rpgjs" | "classic";
  meta: CoursePackMeta;
  challenges: Array<ChallengeJson | ClassicChallengeJson>;
  judges: JudgeJson[];
}

function parseJudge(content: string, sealed: boolean): JudgeJson {
  const value = JSON.parse(content) as unknown;
  const marked = Boolean(value && typeof value === "object" && !Array.isArray(value) && "sealed" in value && (value as Record<string, unknown>).sealed === true);
  if (marked !== sealed) throw new Error("sealed 标记必须与所在目录一致");
  if (marked) {
    const judge = { ...value as Record<string, unknown> };
    delete judge.sealed;
    return judgeSchema.parse(judge);
  }
  return judgeSchema.parse(value);
}

/** 管理端/初始化上传使用与编辑器相同的 project.json 课程格式。 */
export function validatePack(pack: CoursePack): ValidatedPack {
  for (const path of Object.keys(pack)) {
    if (path.startsWith("/") || path.split("/").includes("..") || path.includes("\\")) {
      throw new HttpError(400, "INVALID_PACK_PATH", `非法课程包路径: ${path}`);
    }
    if (path === "start.txt" || path === "course.json") {
      throw new HttpError(400, "LEGACY_FORMAT_REMOVED", `${path} 已废除；请迁移为 project.json + events/*.json`);
    }
  }
  const hasClassic = pack["classic/course.json"] !== undefined;
  const hasRpgjs = pack["project.json"] !== undefined;
  if (hasClassic && hasRpgjs) throw new HttpError(422, "MIXED_COURSE_KIND", "classic 与 RPGJS 入口不能同时存在");
  if (hasClassic) {
    const validated: ValidatedClassicPack = assertValidClassicPack(pack);
    return { kind: "classic", meta: validated.course, challenges: validated.challenges, judges: [] };
  }
  const rawProject = pack["project.json"];
  if (!rawProject) throw new HttpError(400, "INVALID_PACK", "缺少 project.json 或 classic/course.json");
  let meta: ProjectJson;
  try {
    meta = projectSchema.parse(JSON.parse(rawProject));
  } catch (error) {
    throw new HttpError(400, "INVALID_PACK", `project.json 校验失败: ${String(error)}`);
  }
  for (const map of meta.maps) {
    if (!pack[map.file]) throw new HttpError(400, "INVALID_PACK", `缺少地图文件 ${map.file}`);
  }

  const challenges: ChallengeJson[] = [];
  for (const [path, content] of Object.entries(pack)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    try {
      challenges.push(challengeSchema.parse(JSON.parse(content)));
    } catch (error) {
      throw new HttpError(400, "INVALID_PACK", `${path} 校验失败: ${String(error)}`);
    }
  }
  const judges: JudgeJson[] = [];
  const judgeIds = new Set<string>();
  for (const [path, content] of Object.entries(pack)) {
    if (!/^(?:judges|sealed\/judges)\/[^/]+\.json$/.test(path)) continue;
    try {
      const judge = parseJudge(content, path.startsWith("sealed/"));
      if (judgeIds.has(judge.id)) throw new Error(`判题 id 重复: ${judge.id}`);
      judgeIds.add(judge.id);
      judges.push(judge);
    } catch (error) {
      throw new HttpError(400, "INVALID_PACK", `${path} 校验失败: ${String(error)}`);
    }
  }
  for (const challenge of challenges) {
    if (challenge.judge && !judges.some((judge) => judge.id === challenge.judge)) {
      throw new HttpError(400, "INVALID_PACK", `${challenge.id} 引用的判题配置不存在: ${challenge.judge}`);
    }
    const judge = challenge.judge ? judges.find((candidate) => candidate.id === challenge.judge) : undefined;
    if (judge?.kind === "script" && (challenge.lang !== "javascript" || challenge.mode !== "code")) {
      throw new HttpError(400, "INVALID_PACK", `${challenge.id} 的脚本判题要求 lang=javascript、mode=code`);
    }
  }

  const licenses: LicenseEntry[] = [];
  for (const [path, content] of Object.entries(pack)) {
    if (!/^licenses\/[^/]+\.json$/.test(path)) continue;
    try { licenses.push(licenseSchema.parse(JSON.parse(content))); }
    catch (error) { throw new HttpError(400, "INVALID_PACK", `${path} 校验失败: ${String(error)}`); }
  }
  for (const path of Object.keys(pack).filter(isMediaPath)) {
    const mediaId = mediaIdFromPath(path);
    const covered = licenses.some((license) => license.asset === mediaId || (license.pack && mediaId.startsWith(`${license.pack}/`)));
    if (!covered) throw new HttpError(400, "E_LICENSE_MISSING", `媒体缺少许可登记: ${path}`);
  }
  return { kind: "rpgjs", meta, challenges, judges };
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

/** 暂存课程包正文并准备带版本 CAS 的 D1 元数据语句，供上传与初始化共用。
 * 配置 CQ_SEALED 时，整包写入 CQ_SEALED（服务端专用，无客户端读路由）；未配置时回退 D1 pack_json（本地测试路径）。 */
export async function prepareCoursePackWrite(
  env: Env, db: Database, pack: CoursePack, adminId: string,
  existing: CourseRow | null, courseId = newId("crs"),
): Promise<PreparedCoursePackWrite> {
  assertCoursePackSize(pack);
  const { meta, kind } = validatePack(pack);
  if (existing && existing.entry !== (kind === "classic" ? "classic/course.json" : "project.json")) {
    throw new HttpError(409, "COURSE_KIND_CHANGED", "同一课程不能更改课程类型，请使用新的课程 id/slug");
  }
  if (existing && kind === "classic" && existing.id !== meta.id) {
    throw new HttpError(409, "COURSE_KIND_CHANGED", "classic 课程 id 必须保持稳定");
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
    langs: meta.langs.join(","), difficulty: meta.difficulty, entry: kind === "classic" ? "classic/course.json" : "project.json",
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

export async function saveCoursePack(
  env: Env, db: Database, pack: CoursePack, adminId: string,
  additionalStatements?: (row: CourseRow) => DbStatement[],
): Promise<CourseRow> {
  const initial = validatePack(pack);
  const courseId = initial.kind === "classic" ? initial.meta.id : newId("crs");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { meta } = validatePack(pack);
    const existing = await db.prepare("SELECT * FROM courses WHERE slug = ?1").bind(meta.slug).first<CourseRow>();
    const prepared = await prepareCoursePackWrite(env, db, pack, adminId, existing, courseId);
    try {
      const results = await db.batch([prepared.statement, ...(additionalStatements?.(prepared.row) ?? [])]);
      if (results[0]!.changes !== 1) throw new CoursePackVersionConflict();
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

async function verifiedStoredPack(raw: string, row: CourseRow): Promise<CoursePack> {
  if (new TextEncoder().encode(raw).length !== row.bytes || await sha256Hex(raw) !== row.sha256) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包完整性校验失败");
  }
  return parseStoredPack(raw);
}

/** 配置 CQ_SEALED 时从 R2 读取整包（服务端专用）；未配置时只读 D1 本地正文。 */
export async function readCoursePack(env: Env, row: CourseRow): Promise<CoursePack> {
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
    return parseStoredPack(raw);
  }
  if (row.pack_json === null) {
    throw new HttpError(503, "COURSE_PACK_UNAVAILABLE", "课程包存储未配置或内容缺失");
  }
  return verifiedStoredPack(row.pack_json, row);
}

export function publicCourse(row: CourseRow) {
  return {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary,
    langs: row.langs.split(",").filter(Boolean), difficulty: row.difficulty,
    version: row.version, bytes: row.bytes, sha256: row.sha256,
    kind: row.entry === "classic/course.json" ? "classic" : "rpgjs",
  };
}
