import { compareOutput, judge, type JudgeConfig } from "@codequest/judge";
import { HttpError } from "../http-error.ts";
import type { ClassicChallengeJson, ClassicLevelJson } from "./format.ts";
import type { ClassicAttemptCheck, ClassicAttemptRun, ClassicCaseVerdict } from "./protocol.ts";
import type { ValidatedClassicPack } from "./validate.ts";

export interface ClassicJudgeDecision {
  passed: boolean;
  score: number;
  results: ClassicCaseVerdict[];
  checks: ClassicAttemptCheck[];
}

const CASE_MODES = new Set(["exact", "eol", "ws", "regex-line", "numeric-tol"]);

function judgeConfig(challenge: ClassicChallengeJson): JudgeConfig {
  return {
    cases: challenge.testCases.map((test) => ({
      id: test.id,
      name: test.name,
      stdin: test.stdin,
      expected: test.expected,
      mode: test.mode && CASE_MODES.has(test.mode) ? test.mode : "eol",
      tolerance: test.tolerance,
      weight: test.weight,
    })),
  };
}

export async function judgeClassicAttempt(
  pack: ValidatedClassicPack,
  level: ClassicLevelJson,
  runs: ClassicAttemptRun[],
  checks: ClassicAttemptCheck[] = [],
): Promise<ClassicJudgeDecision> {
  if (!level.challenge) throw new HttpError(422, "CHALLENGE_MISSING", "该关卡没有挑战");
  const challenge = pack.challenges.find((item) => item.id === level.challenge!.challengeId)!;
  const expectedIds = new Set(challenge.testCases.map((test) => test.id));
  const submitted = new Set(runs.map((run) => run.caseId));
  if (runs.length !== expectedIds.size || submitted.size !== runs.length ||
    [...expectedIds].some((id) => !submitted.has(id))) {
    throw new HttpError(422, "CLASSIC_JUDGE_MISMATCH", "运行结果必须完整且每个 case 只能提交一次");
  }
  const expectedChecks = new Set((challenge.c2w?.runtimeChecks ?? []).map((check) => check.id));
  const submittedChecks = new Set(checks.map((check) => check.checkId));
  if (checks.length !== expectedChecks.size || submittedChecks.size !== checks.length ||
    [...expectedChecks].some((id) => !submittedChecks.has(id))) {
    throw new HttpError(422, "CLASSIC_JUDGE_MISMATCH", "runtimeChecks 结果必须完整且每个检查只能提交一次");
  }
  const byId = new Map(runs.map((run) => [run.caseId, run]));
  const config = judgeConfig(challenge);
  const result = await judge(async (_stdin, index) => {
    const run = byId.get(config.cases[index]!.id)!;
    return { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode };
  }, config);
  const caseById = new Map(challenge.testCases.map((test) => [test.id, test]));
  const results: ClassicCaseVerdict[] = result.results.map((item) => {
    const testCase = caseById.get(item.id)!;
    if (testCase.visibility !== "public") {
      return { caseId: item.id, visibility: testCase.visibility, passed: item.passed, reason: item.reason };
    }
    return {
      caseId: item.id, visibility: "public", passed: item.passed, reason: item.reason,
      actual: item.actual, stderr: item.stderr, exitCode: item.exitCode,
      expected: testCase.expected,
      diff: compareOutput(testCase.expected, item.actual, testCase.mode ?? "eol", testCase.tolerance),
    };
  });
  const normalizedChecks = checks.map((check) => ({ checkId: check.checkId, passed: check.passed }));
  return {
    passed: result.passed && normalizedChecks.every((check) => check.passed),
    score: result.score,
    results,
    checks: normalizedChecks,
  };
}
