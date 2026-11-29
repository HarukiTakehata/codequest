import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { HttpError } from "../http-error.ts";
import { nowIso } from "../time.ts";
import { assertRevision } from "./attempts.ts";
import { applyClassicVariableWrites, ClassicDialogueError, replayClassicDialogue } from "./dialogue-runtime.ts";
import { fingerprint, loadClassicProgress, saveClassicProgress } from "./progress-store.ts";
import type { ClassicProgressData } from "./progress-schema.ts";
import type { ClassicCompletionRequest, ClassicCompletionResult } from "./protocol.ts";
import { normalizeClassicProgress } from "./state.ts";
import type { LoadedClassicCourse } from "./store.ts";

export async function completeClassicLevel(
  c: Context<AppEnv>,
  course: LoadedClassicCourse,
  progress: ClassicProgressData,
  levelId: string,
  request: ClassicCompletionRequest,
): Promise<{ completion: ClassicCompletionResult; progress: ClassicProgressData }> {
  const already = Object.entries(progress.levels).find(([, state]) =>
    state.status === "completed" && state.completionId === request.completionId);
  if (already) {
    const state = already[1];
    if (state.status !== "completed") throw new HttpError(409, "COMPLETION_CONFLICT", "完成状态冲突");
    return {
      completion: { completionId: request.completionId, levelId: already[0], completedAt: state.passedAt },
      progress,
    };
  }
  const pending = progress.pendingCompletions[request.completionId];
  if (!pending || pending.levelId !== levelId) throw new HttpError(404, "COMPLETION_NOT_FOUND", "待完成对话不存在或不属于该关卡");
  assertRevision(request.baseRevision, progress.revision);
  const level = course.pack.levels[levelId];
  const current = progress.levels[levelId];
  if (!level || !current || current.status !== "awaiting_outro" || current.completionId !== request.completionId) {
    throw new HttpError(409, "COMPLETION_CONFLICT", "关卡不在待完成状态");
  }
  let variables: ClassicProgressData["variables"];
  try {
    variables = applyClassicVariableWrites(pending.variables, level.rewards.variables ?? []);
    if (level.dialogue.outroDialogueId) {
      variables = replayClassicDialogue(
        course.pack.dialogues[level.dialogue.outroDialogueId]!, variables, request.outroTrace ?? [],
        (id) => progress.levels[id]?.status === "completed",
      );
    } else if (request.outroTrace?.length) {
      throw new ClassicDialogueError("该关卡没有 outro 对话，不能提交选项轨迹");
    }
  } catch (error) {
    if (error instanceof ClassicDialogueError) throw new HttpError(422, error.code, error.message);
    throw error;
  }
  const now = nowIso();
  const next: ClassicProgressData = {
    ...progress, levels: { ...progress.levels }, pendingCompletions: { ...progress.pendingCompletions },
    variables, points: progress.points + (level.rewards.points ?? 0),
    revision: progress.revision + 1, updated_at: now,
  };
  delete next.pendingCompletions[request.completionId];
  next.levels[levelId] = {
    status: "completed", passedAt: now, bestScore: pending.score, attemptCount: current.attemptCount,
    fingerprint: await fingerprint(level), lastAttemptId: pending.attemptId, completionId: request.completionId,
  };
  const written = normalizeClassicProgress(course.pack.course.levelOrder, course.pack.levels, next);
  if (!await saveClassicProgress(c.get("db"), c.get("user").id, course.row.id, written, progress.revision)) {
    const latest = await loadClassicProgress(c, course);
    const state = latest.levels[levelId];
    if (state?.status === "completed" && state.completionId === request.completionId) {
      return { completion: { completionId: request.completionId, levelId, completedAt: state.passedAt }, progress: latest };
    }
    throw new HttpError(409, "REVISION_CONFLICT", "进度并发更新，请刷新后重试");
  }
  return {
    completion: { completionId: request.completionId, levelId, completedAt: now },
    progress: written,
  };
}
