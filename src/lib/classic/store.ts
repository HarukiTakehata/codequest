import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { HttpError } from "../http-error.ts";
import { getCachedClassicPack, rememberClassicPack } from "../course-cache.ts";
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
  // 键含 pack_key + sha256；命中时跳过整包 R2 读取、sha256 重算与 zod 校验。
  const cached = getCachedClassicPack(row.pack_key, row.sha256);
  if (cached) return { row, pack: cached.validated };
  const files = await readStoredSourcePack(c, row);
  const pack = assertValidClassicPack(files);
  rememberClassicPack(row.pack_key, row.sha256, row.bytes, files, pack);
  return { row, pack };
}
