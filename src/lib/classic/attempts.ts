import type { Context } from "hono";
import type { AppEnv } from "../../context";
import { HttpError } from "../http-error.ts";
import { nowIso } from "../time.ts";
import { replayClassicDialogue, ClassicDialogueError } from "./dialogue-runtime.ts";
import { loadClassicProgress, saveClassicProgress } from "./progress-store.ts";
import type { ClassicProgressData } from "./progress-schema.ts";
import type { ClassicAttemptRequest, ClassicAttemptVerdict } from "./protocol.ts";
import { judgeClassicAttempt } from "./judge.ts";
import { minimalCaseResults, receiptVerdict } from "./receipts.ts";
import { normalizeClassicProgress, trimClassicReceipts } from "./state.ts";
import type { LoadedClassicCourse } from "./store.ts";

export async function recordClassicAttempt(
  c: Context<AppEnv>,
  course: LoadedClassicCourse,
  progress: ClassicProgressData,
  request: ClassicAttemptRequest,
): Promise<{ verdict: ClassicAttemptVerdict; progress: ClassicProgressData }> {
  const existing = progress.attemptReceipts[request.attemptId];
  if (existing) return replayReceipt(progress, request, existing);
  if (request.courseVersion !== course.pack.course.version) {
    throw new HttpError(409, "COURSE_VERSION_CHANGED", "课程版本已变化，请重新拉取课程与进度");
  }
  assertRevision(request.baseRevision, progress.revision);
  const level = course.pack.levels[request.levelId];
  if (!level) throw new HttpError(404, "LEVEL_NOT_FOUND", "关卡不存在");
  if (!level.challenge) throw new HttpError(422, "CHALLENGE_MISSING", "该关卡没有挑战");
  if (level.challenge.challengeId !== request.challengeId) {
    throw new HttpError(422, "CHALLENGE_MISMATCH", "challengeId 与关卡配置不一致");
  }
  const current = progress.levels[level.id];
  if (!current || current.status === "locked") throw new HttpError(403, "LEVEL_LOCKED", "关卡尚未解锁");
  if (current.status === "awaiting_outro") throw new HttpError(409, "COMPLETION_PENDING", "请先完成出场对话");
  const isCompleted = (levelId: string) => progress.levels[levelId]?.status === "completed";
  const introVariables = replayIntro(course, progress, level, request.introTrace, isCompleted);
  const decision = await judgeClassicAttempt(course.pack, level, request.runs, request.checks);
  const now = nowIso();
  const attemptCount = current.attemptCount + 1;
  const completionId = decision.passed && current.status !== "completed" ? crypto.randomUUID() : undefined;
  const next: ClassicProgressData = {
    ...progress,
    levels: { ...progress.levels },
    pendingCompletions: { ...progress.pendingCompletions },
    attemptReceipts: { ...progress.attemptReceipts },
  };
  if (current.status === "completed") {
    next.levels[level.id] = {
      ...current, attemptCount, bestScore: Math.max(current.bestScore, decision.score),
      lastAttemptId: request.attemptId,
    };
  } else if (completionId) {
    next.levels[level.id] = { status: "awaiting_outro", completionId, attemptId: request.attemptId, score: decision.score, attemptCount };
    next.pendingCompletions[completionId] = {
      levelId: level.id, attemptId: request.attemptId, score: decision.score,
      variables: introVariables, createdAt: now,
    };
  } else {
    next.levels[level.id] = { status: "in_progress", attemptCount, lastAttemptId: request.attemptId };
  }
  const outroDialogueId = completionId ? level.dialogue.outroDialogueId : undefined;
  next.attemptReceipts[request.attemptId] = {
    attemptId: request.attemptId, levelId: level.id, challengeId: request.challengeId,
    codeHash: request.codeHash, courseVersion: request.courseVersion,
    passed: decision.passed, score: decision.score,
    ...(completionId ? { completionId } : {}),
    ...(outroDialogueId ? { outroDialogueId } : {}),
    createdAt: now,
    verdict: {
      passed: decision.passed, score: decision.score,
      results: minimalCaseResults(decision.results),
      checks: decision.checks,
    },
  };
  next.revision = progress.revision + 1;
  next.updated_at = now;
  const written = trimClassicReceipts(normalizeClassicProgress(course.pack.course.levelOrder, course.pack.levels, next));
  if (!await saveClassicProgress(c.get("db"), c.get("user").id, course.row.id, written, progress.revision)) {
    return replayReceipt(await loadClassicProgress(c, course), request, written.attemptReceipts[request.attemptId]!);
  }
  return {
    progress: written,
    verdict: {
      attemptId: request.attemptId, passed: decision.passed, score: decision.score,
      results: decision.results, checks: decision.checks, createdAt: now,
      ...(completionId ? { completionId } : {}),
      ...(outroDialogueId ? { outroDialogueId } : {}),
    },
  };
}

export function replayIntro(
  course: LoadedClassicCourse,
  progress: ClassicProgressData,
  level: LoadedClassicCourse["pack"]["levels"][string],
  trace: ClassicAttemptRequest["introTrace"],
  isCompleted: (levelId: string) => boolean,
): ClassicProgressData["variables"] {
  try {
    if (level.dialogue.introDialogueId) {
      return replayClassicDialogue(course.pack.dialogues[level.dialogue.introDialogueId]!, progress.variables, trace, isCompleted);
    }
    if (trace.length) throw new ClassicDialogueError("该关卡没有 intro 对话，不能提交选项轨迹");
    return { ...progress.variables };
  } catch (error) {
    if (error instanceof ClassicDialogueError) throw new HttpError(422, error.code, error.message);
    throw error;
  }
}

async function replayReceipt(
  progress: ClassicProgressData,
  request: ClassicAttemptRequest,
  receipt: NonNullable<ClassicProgressData["attemptReceipts"][string]>,
) {
  if (receipt.codeHash !== request.codeHash || receipt.courseVersion !== request.courseVersion ||
    receipt.levelId !== request.levelId || receipt.challengeId !== request.challengeId) {
    throw new HttpError(409, "ATTEMPT_CONFLICT", "同一 attemptId 已用于不同请求");
  }
  return { verdict: receiptVerdict(receipt), progress };
}

export function assertRevision(actual: number, expected: number): void {
  if (actual !== expected) throw new HttpError(409, "REVISION_CONFLICT", "进度修订号已变化，请刷新后重试");
}
