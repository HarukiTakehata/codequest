import {
  containsLevelPassed, type ClassicCourseJson, type ClassicLevelJson, type ClassicVariables,
} from "./format.ts";
import type { ClassicReuse } from "./validate-reuse.ts";
import {
  classicIssue, validateClassicCondition, type ClassicValidationIssue,
} from "./validation-helpers.ts";

export function validateClassicLevels(
  course: ClassicCourseJson,
  levels: ClassicLevelJson[],
  dialogueIds: Set<string>,
  reuse: ClassicReuse,
  issues: ClassicValidationIssue[],
): void {
  const levelIds = new Set(course.levelOrder);
  for (const level of levels) {
    const path = `classic/levels/${level.id}.json`;
    if (!course.chapters.some((chapter) => chapter.id === level.chapterId)) {
      issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", path, `章节不存在: ${level.chapterId}`, "$.chapterId"));
    }
    for (const dialogueId of [level.dialogue.introDialogueId, level.dialogue.outroDialogueId]) {
      if (dialogueId && !dialogueIds.has(dialogueId)) {
        issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `对话引用不存在: ${dialogueId}`, "$.dialogue"));
      }
    }
    if (level.unlock.kind === "condition") {
      if (!level.unlock.conditions.some(containsLevelPassed)) {
        issues.push(classicIssue("CLASSIC_UNLOCK_INVALID", path, "条件解锁至少需要一个 levelPassed 条件", "$.unlock.conditions"));
      }
      level.unlock.conditions.forEach((condition, index) => validateClassicCondition(
        condition, { variables: course.variables, levelIds, path, issues }, `$.unlock.conditions[${index}]`,
      ));
    }
    validateWrites(level.rewards.variables ?? [], course.variables, path, "$.rewards.variables", issues);
    if (!level.challenge) continue;
    const challenge = reuse.challengeById.get(level.challenge.challengeId);
    if (!challenge) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战引用不存在: ${level.challenge.challengeId}`, "$.challenge.challengeId"));
      continue;
    }
    if (!course.langs.includes(challenge.lang)) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战语言不在课程 langs 中: ${challenge.lang}`, "$.challenge.challengeId"));
    }
    if (challenge.mode === "term" && challenge.termMode !== "script") {
      issues.push(classicIssue("CHALLENGE_INVALID", path, "classic 只接受 term/script 终端挑战", "$.challenge.challengeId"));
    }
    if (challenge.termMode === "explore") {
      issues.push(classicIssue("CHALLENGE_INVALID", path, "classic 不接受 explore 挑战", "$.challenge.challengeId"));
    }
    if (course.c2wMode && !challenge.c2w) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, "c2w 模式下的挑战必须配置 c2w.command", "$.challenge.challengeId"));
    }
  }
}

function validateWrites(
  writes: Array<{ key: string; op: string; value: unknown }>,
  variables: ClassicVariables,
  path: string,
  jsonPath: string,
  issues: ClassicValidationIssue[],
): void {
  for (const write of writes) {
    if (!(write.key in variables)) issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", path, `变量未声明: ${write.key}`, jsonPath));
    else if (write.op !== "set" && (typeof write.value !== "number" || typeof variables[write.key] !== "number")) {
      issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", path, "add/sub 只能用于数字变量和数字值", jsonPath));
    }
  }
}
