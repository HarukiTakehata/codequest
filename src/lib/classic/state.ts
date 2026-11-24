import { evaluateCondition, type ClassicLevelJson } from "./format.ts";
import type { ClassicProgressData as Progress } from "./progress-schema.ts";

export function isClassicLevelUnlocked(
  level: ClassicLevelJson,
  levelOrder: string[],
  progress: Progress,
): boolean {
  if (level.unlock.kind === "sequential") {
    const index = levelOrder.indexOf(level.id);
    return index === 0 || progress.levels[levelOrder[index - 1]!]?.status === "completed";
  }
  return level.unlock.conditions.every((condition) => evaluateCondition(
    condition, progress.variables, (levelId) => progress.levels[levelId]?.status === "completed",
  ));
}

export function normalizeClassicProgress(
  levelOrder: string[],
  levels: Record<string, ClassicLevelJson>,
  progress: Progress,
): Progress {
  const normalized: Record<string, Progress["levels"][string]> = {};
  for (const levelId of levelOrder) {
    const current = progress.levels[levelId];
    if (current?.status === "completed" || current?.status === "awaiting_outro") normalized[levelId] = current;
    else if (isClassicLevelUnlocked(levels[levelId]!, levelOrder, progress)) {
      normalized[levelId] = current?.status === "in_progress"
        ? current : { status: "in_progress", attemptCount: 0 };
    } else normalized[levelId] = { status: "locked" };
  }
  const currentLevelId = levelOrder.find((id) => normalized[id]?.status === "in_progress" || normalized[id]?.status === "awaiting_outro");
  const next = { ...progress, levels: normalized };
  if (currentLevelId) next.current_level_id = currentLevelId;
  else delete next.current_level_id;
  return next;
}

export function initialClassicProgress(
  courseId: string,
  courseVersion: string,
  variables: Progress["variables"],
  levelOrder: string[],
  levels: Record<string, ClassicLevelJson>,
  now: string,
): Progress {
  return normalizeClassicProgress(levelOrder, levels, {
    engine: "classic", course_id: courseId, course_version: courseVersion, revision: 0,
    levels: {}, variables: { ...variables }, points: 0, dialogueCheckpoints: {},
    attemptReceipts: {}, pendingCompletions: {}, updated_at: now,
  });
}

export function trimClassicReceipts(progress: Progress): Progress {
  const entries = Object.entries(progress.attemptReceipts).reverse();
  return { ...progress, attemptReceipts: Object.fromEntries(entries.slice(0, 50)) };
}
