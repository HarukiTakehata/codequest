import type { JudgeJson } from "../course-format.ts";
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
    const challenge = reuse.challengeById.get(level.challenge.challengeId);
    if (!challenge) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战引用不存在: ${level.challenge.challengeId}`, "$.challenge.challengeId"));
      continue;
    }
    if (!course.langs.includes(challenge.lang)) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, `挑战语言不在课程 langs 中: ${challenge.lang}`, "$.challenge.challengeId"));
    }
    if (challenge.mode === "term" && challenge.termMode !== "script") {
      issues.push(classicIssue("CHALLENGE_INVALID", path, "classic 只接受 code 或 term/script 挑战", "$.challenge.challengeId"));
    }
    if (challenge.termMode === "explore" || challenge.token !== undefined) {
      issues.push(classicIssue("CHALLENGE_INVALID", path, "classic 不接受 explore 或 token 挑战", "$.challenge.challengeId"));
    }
    const authoritative = challenge.judge ? reuse.judgeById.get(challenge.judge) : undefined;
    if (!authoritative) {
      issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, `判题引用不存在: ${challenge.judge ?? ""}`, "$.challenge.challengeId"));
      continue;
    }
    if (authoritative.judge.kind !== "oi") {
      issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, "classic 只接受 OI stdio judge", "$.challenge.challengeId"));
      continue;
    }
    const publicId = level.challenge.publicJudgeId;
    if (authoritative.sealed && !publicId) {
      issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, "密封 judge 必须提供 publicJudgeId", "$.challenge.publicJudgeId"));
      continue;
    }
    if (publicId) {
      const publicJudge = reuse.judgeById.get(publicId);
      if (!publicJudge || publicJudge.sealed) {
        issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, `公开 judge 不存在或位于 sealed: ${publicId}`, "$.challenge.publicJudgeId"));
      } else if (!authoritative.sealed && publicId !== challenge.judge) {
        issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, "公开挑战的 publicJudgeId 必须与 challenge.judge 一致", "$.challenge.publicJudgeId"));
      } else if (authoritative.sealed && !sameCases(publicJudge.judge, authoritative.judge)) {
        issues.push(classicIssue("CLASSIC_JUDGE_MISMATCH", path, "公开/密封 judge 的 case ID 与 stdin 集合必须完全一致", "$.challenge.publicJudgeId"));
      }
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

function sameCases(a: JudgeJson, b: JudgeJson): boolean {
  if (a.kind !== "oi" || b.kind !== "oi" || a.cases.length !== b.cases.length) return false;
  const other = new Map(b.cases.map((item) => [item.id, item.stdin]));
  return a.cases.every((item) => other.get(item.id) === item.stdin);
}
