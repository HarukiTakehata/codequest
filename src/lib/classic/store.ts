import type { Context } from "hono";
import type { AppEnv } from "../../context";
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
  return { row, pack: assertValidClassicPack(files) };
}
