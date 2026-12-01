import type { Context } from "hono";
import type { AppEnv } from "../../context";
import type { Database } from "../../db/index.ts";
import { sha256Hex } from "../crypto.ts";
import { HttpError } from "../http-error.ts";
import { nowIso } from "../time.ts";
import type { ClassicLevelJson } from "./format.ts";
import {
  classicProgressSchema, type ClassicProgressData,
} from "./progress-schema.ts";
import {
  initialClassicProgress, normalizeClassicProgress,
} from "./state.ts";
import type { LoadedClassicCourse } from "./store.ts";

export async function loadClassicProgress(
  c: Context<AppEnv>, course: LoadedClassicCourse,
): Promise<ClassicProgressData> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const row = await c.get("db").prepare(
      "SELECT data_json FROM progress WHERE user_id = ?1 AND course_id = ?2",
    ).bind(c.get("user").id, course.row.id).first<{ data_json: string }>();
    const now = nowIso();
    if (!row) {
      const progress = initialClassicProgress(
        course.row.id, course.pack.course.version, course.pack.course.variables,
        course.pack.course.levelOrder, course.pack.levels, now,
      );
      if (await saveClassicProgress(c.get("db"), c.get("user").id, course.row.id, progress, 0)) return progress;
      continue;
    }
    const progress = parseProgress(row.data_json, course.row.id);
    let next = progress.course_version === course.pack.course.version
      ? await reconcileFingerprints(course.pack.levels, progress)
      : await migrateProgress(course, progress, now);
    const normalized = normalizeClassicProgress(course.pack.course.levelOrder, course.pack.levels, next);
    if (JSON.stringify(normalized) !== JSON.stringify(next)) {
      next = { ...normalized, revision: next.revision + 1, updated_at: now };
    } else next = normalized;
    if (JSON.stringify(next) === JSON.stringify(progress)) return progress;
    if (await saveClassicProgress(c.get("db"), c.get("user").id, course.row.id, next, progress.revision)) return next;
  }
  throw new HttpError(409, "REVISION_CONFLICT", "进度并发更新，请刷新后重试");
}

export async function saveClassicProgress(
  db: Database,
  userId: string,
  courseId: string,
  progress: ClassicProgressData,
  expectedRevision: number,
): Promise<boolean> {
  const result = await db.prepare(`INSERT INTO progress (user_id, course_id, data_json, updated_at)
    VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(user_id, course_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at
    WHERE json_extract(progress.data_json, '$.revision') = ?5`)
    .bind(userId, courseId, JSON.stringify(progress), progress.updated_at, expectedRevision).run();
  return result.changes === 1;
}

function parseProgress(raw: string, courseId: string): ClassicProgressData {
  let value: unknown;
  try { value = JSON.parse(raw) as unknown; }
  catch { throw new HttpError(409, "CLASSIC_PROGRESS_INVALID", "classic 进度 JSON 损坏"); }
  if (value && typeof value === "object" && !Array.isArray(value) && (value as Record<string, unknown>).engine === "rpgjs") {
    throw new HttpError(409, "COURSE_KIND_CHANGED", "RPGJS 进度不能被 classic 解释");
  }
  const parsed = classicProgressSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(409, "CLASSIC_PROGRESS_INVALID", "classic 进度不符合专用 schema");
  if (parsed.data.course_id !== courseId) throw new HttpError(409, "CLASSIC_PROGRESS_INVALID", "进度课程 id 不匹配");
  return parsed.data;
}

async function reconcileFingerprints(
  levels: Record<string, ClassicLevelJson>, progress: ClassicProgressData,
): Promise<ClassicProgressData> {
  const next = { ...progress, levels: { ...progress.levels } };
  let changed = false;
  for (const [levelId, state] of Object.entries(progress.levels)) {
    if (state.status !== "completed" || !levels[levelId]) continue;
    if (state.fingerprint !== await fingerprint(levels[levelId]!)) {
      next.levels[levelId] = { status: "locked" };
      changed = true;
    }
  }
  return changed ? next : progress;
}

async function migrateProgress(
  course: LoadedClassicCourse, previous: ClassicProgressData, now: string,
): Promise<ClassicProgressData> {
  const variables = Object.fromEntries(Object.entries(course.pack.course.variables).map(([key, fallback]) => [
    key, Object.prototype.hasOwnProperty.call(previous.variables, key) ? previous.variables[key] : fallback,
  ]));
  const levels: ClassicProgressData["levels"] = {};
  for (const levelId of course.pack.course.levelOrder) {
    const level = course.pack.levels[levelId]!;
    const old = previous.levels[levelId];
    levels[levelId] = old?.status === "completed" && old.fingerprint === await fingerprint(level)
      ? old : { status: "locked" };
  }
  return {
    engine: "classic", course_id: course.row.id, course_version: course.pack.course.version,
    revision: previous.revision + 1, levels, variables, points: previous.points,
    dialogueCheckpoints: {}, attemptReceipts: {}, pendingCompletions: {}, updated_at: now,
  };
}

export async function fingerprint(level: ClassicLevelJson): Promise<string> {
  return sha256Hex(level.challenge?.challengeId ?? level.id);
}
