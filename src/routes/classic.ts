import { Hono } from "hono";
import type { AppEnv } from "../context";
import { recordClassicAttempt } from "../lib/classic/attempts";
import { completeClassicLevel, startClassicNarrativeCompletion } from "../lib/classic/completion";
import { classicLevelDetail, classicOutline } from "../lib/classic/dto";
import { parseBody } from "../lib/http";
import { HttpError } from "../lib/http-error";
import {
  classicAttemptRequestSchema, classicCompletionRequestSchema, classicNarrativeRequestSchema,
} from "../lib/classic/protocol";
import { loadClassicProgress } from "../lib/classic/progress-store";
import { loadClassicCourse } from "../lib/classic/store";
import { requireUser } from "../middleware/identity";

export const classicRoutes = new Hono<AppEnv>();
classicRoutes.use("*", requireUser);

classicRoutes.get("/courses/:id/classic", async (c) => {
  const course = await loadClassicCourse(c, c.req.param("id"));
  const progress = await loadClassicProgress(c, course);
  return c.json(classicOutline(course.pack, progress));
});

classicRoutes.get("/courses/:id/classic/levels/:levelId", async (c) => {
  const course = await loadClassicCourse(c, c.req.param("id"));
  const levelId = c.req.param("levelId");
  const level = course.pack.levels[levelId];
  if (!level) throw new HttpError(404, "LEVEL_NOT_FOUND", "关卡不存在");
  const progress = await loadClassicProgress(c, course);
  if (progress.levels[levelId]?.status === "locked") throw new HttpError(403, "LEVEL_LOCKED", "关卡尚未解锁");
  return c.json(classicLevelDetail(course.pack, progress, level));
});

classicRoutes.post("/courses/:id/classic/levels/:levelId/attempt", async (c) => {
  const body = await parseBody(c, classicAttemptRequestSchema);
  if (body.levelId !== c.req.param("levelId")) throw new HttpError(422, "LEVEL_MISMATCH", "请求 levelId 与路径不一致");
  const course = await loadClassicCourse(c, c.req.param("id"));
  const progress = await loadClassicProgress(c, course);
  const result = await recordClassicAttempt(c, course, progress, body);
  return c.json({ verdict: { ...result.verdict, progress: result.progress } });
});

classicRoutes.post("/courses/:id/classic/levels/:levelId/complete", async (c) => {
  const body = await parseBody(c, classicCompletionRequestSchema);
  const course = await loadClassicCourse(c, c.req.param("id"));
  const progress = await loadClassicProgress(c, course);
  const result = await completeClassicLevel(c, course, progress, c.req.param("levelId"), body);
  return c.json(result);
});

classicRoutes.post("/courses/:id/classic/levels/:levelId/narrative", async (c) => {
  const body = await parseBody(c, classicNarrativeRequestSchema);
  const course = await loadClassicCourse(c, c.req.param("id"));
  const progress = await loadClassicProgress(c, course);
  const result = await startClassicNarrativeCompletion(c, course, progress, c.req.param("levelId"), body);
  return c.json(result);
});
