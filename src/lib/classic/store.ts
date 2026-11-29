import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { sha256Hex } from "../crypto.ts";
import { HttpError } from "../http-error.ts";
import { readStoredSourcePack, storedCourse, type StoredCourse } from "../../routes/courses.ts";
import { assertValidClassicPack, type ValidatedClassicPack } from "./validate.ts";

export interface LoadedClassicCourse {
  row: StoredCourse;
  pack: ValidatedClassicPack;
}

export async function loadClassicCourse(c: Context<AppEnv>, id: string): Promise<LoadedClassicCourse> {
  const row = await storedCourse(c, id);
  if (!row) throw new HttpError(404, "COURSE_NOT_FOUND", "课程不存在或未发布");
  if (row.entry !== "classic/course.json") throw new HttpError(404, "COURSE_NOT_FOUND", "该课程不是 classic 按关课程");
  const files = await readStoredSourcePack(c, row);
  if (row.current_version_id) await attachSealedJudges(c, row.current_version_id, files);
  return { row, pack: assertValidClassicPack(files) };
}

async function attachSealedJudges(
  c: Context<AppEnv>, versionId: string, files: Record<string, string>,
): Promise<void> {
  const rows = await c.get("db").prepare(
    "SELECT path, sha256, size FROM version_blobs WHERE version_id = ?1 AND layer = 'sealed' AND path LIKE 'sealed/judges/%'",
  ).bind(versionId).all<{ path: string; sha256: string; size: number }>();
  if (!rows.results.length) return;
  if (!c.env.CQ_SEALED) throw new HttpError(503, "STORAGE_UNAVAILABLE", "CQ_SEALED R2 绑定未配置，无法读取密封判题");
  for (const row of rows.results) {
    const object = await c.env.CQ_SEALED.get(`blob/${row.sha256}`);
    if (!object || object.size !== row.size) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "密封判题对象缺失或大小不符");
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (await sha256Hex(bytes) !== row.sha256) throw new HttpError(503, "COURSE_CONTENT_UNAVAILABLE", "密封判题对象哈希不符");
    files[row.path] = new TextDecoder().decode(bytes);
  }
}
