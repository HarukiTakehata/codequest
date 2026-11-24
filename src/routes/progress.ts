import { Hono } from "hono";
import type { AppEnv } from "../context";
import { loadClassicProgress } from "../lib/classic/progress-store";
import { loadClassicCourse } from "../lib/classic/store";
import { requireUser } from "../middleware/identity";

export const progressRoutes = new Hono<AppEnv>();
progressRoutes.use("*", requireUser);

/** classic 进度只读；写入只能通过 attempt/completion API 在服务端原子完成。 */
progressRoutes.get("/progress/:courseId", async (c) => {
  const classic = await loadClassicCourse(c, c.req.param("courseId"));
  return c.json({ progress: await loadClassicProgress(c, classic) });
});
