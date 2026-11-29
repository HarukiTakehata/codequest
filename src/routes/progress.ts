import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../context";
import { parseBody } from "../lib/http";
import { HttpError } from "../lib/http-error";
import { loadClassicProgress } from "../lib/classic/progress-store";
import { loadClassicCourse } from "../lib/classic/store";
import { nowIso } from "../lib/time";
import { requireUser } from "../middleware/identity";

export const progressRoutes = new Hono<AppEnv>();
progressRoutes.use("*", requireUser);

export interface ProgressData {
  engine?: "rpgjs" | "classic";
  course_id?: string;
  course_version?: string;
  room_id?: string;
  map_id?: string | null;
  variables?: Record<string, unknown>;
  /** 旧客户端兼容字段；不再使用剧本 scene/pointer。 */
  vars?: Record<string, unknown>;
  challenges?: Record<string, { passed: boolean; score: number; code?: string }>;
  hints?: string[];
  updated_at?: string;
  [key: string]: unknown;
}

export function emptyProgress(): ProgressData {
  return { engine: "rpgjs", map_id: null, variables: {}, challenges: {}, hints: [] };
}

/** 离线改动合并：对象字段按 key 合并，hints 取并集，标量以新值覆盖（设计 §7.1 R8）。 */
export function mergeProgress(old: ProgressData, incoming: ProgressData): ProgressData {
  const mergeMap = (a: unknown, b: unknown) => ({ ...(a ?? {}), ...(b ?? {}) });
  return {
    ...old,
    ...incoming,
    variables: mergeMap(old.variables, incoming.variables),
    vars: mergeMap(old.vars, incoming.vars),
    challenges: mergeMap(old.challenges, incoming.challenges),
    hints: [...new Set([...(old.hints ?? []), ...(incoming.hints ?? [])])],
  };
}

progressRoutes.get("/progress/:courseId", async (c) => {
  const row = await c.get("db").prepare(
    "SELECT data_json, updated_at FROM progress WHERE user_id = ?1 AND course_id = ?2",
  ).bind(c.get("user").id, c.req.param("courseId")).first<{ data_json: string; updated_at: string }>();
  if (row) return c.json({ progress: JSON.parse(row.data_json) as ProgressData });
  const course = await c.get("db").prepare("SELECT entry FROM courses WHERE id = ?1 AND enabled = 1")
    .bind(c.req.param("courseId")).first<{ entry: string }>();
  if (course?.entry === "classic/course.json") {
    const classic = await loadClassicCourse(c, c.req.param("courseId"));
    return c.json({ progress: await loadClassicProgress(c, classic) });
  }
  return c.json({ progress: emptyProgress() });
});

progressRoutes.put("/progress/:courseId", async (c) => {
  const incoming = await parseBody(c, z.record(z.string(), z.unknown())) as ProgressData;
  const courseId = c.req.param("courseId");
  const userId = c.get("user").id;
  const db = c.get("db");
  if (incoming.engine === "classic") throw new HttpError(403, "CLASSIC_PROGRESS_READ_ONLY", "classic 进度只能由 attempt/completion API 写入");
  const course = await db.prepare("SELECT entry FROM courses WHERE id = ?1").bind(courseId).first<{ entry: string }>();
  if (course?.entry === "classic/course.json") throw new HttpError(403, "CLASSIC_PROGRESS_READ_ONLY", "classic 进度只能由 attempt/completion API 写入");
  const row = await db.prepare(
    "SELECT data_json FROM progress WHERE user_id = ?1 AND course_id = ?2",
  ).bind(userId, courseId).first<{ data_json: string }>();
  if (row && (JSON.parse(row.data_json) as ProgressData).engine === "classic") {
    throw new HttpError(403, "CLASSIC_PROGRESS_READ_ONLY", "classic 进度只能由 attempt/completion API 写入");
  }
  const merged = mergeProgress(row ? JSON.parse(row.data_json) as ProgressData : emptyProgress(), incoming);
  merged.updated_at = nowIso();
  await db.prepare(`INSERT INTO progress (user_id, course_id, data_json, updated_at)
    VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(user_id, course_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`)
    .bind(userId, courseId, JSON.stringify(merged), merged.updated_at).run();
  return c.json({ progress: merged });
});
