import { compareOutput, judge } from "@codequest/judge";
import type { JudgeJson } from "../course-format.ts";
import { HttpError } from "../http-error.ts";
import type { ClassicAttemptRun, ClassicCaseVerdict } from "./protocol.ts";
import type { ClassicLevelJson } from "./format.ts";
import type { ValidatedClassicPack } from "./validate.ts";

export interface ClassicJudgeDecision {
  passed: boolean;
  score: number;
  results: ClassicCaseVerdict[];
}

export async function judgeClassicAttempt(
  pack: ValidatedClassicPack,
  level: ClassicLevelJson,
  runs: ClassicAttemptRun[],
): Promise<ClassicJudgeDecision> {
  const challenge = pack.challenges.find((item) => item.id === level.challenge.challengeId)!;
  const authoritative = pack.judgeById.get(challenge.judge!)!;
  const publicId = level.challenge.publicJudgeId ?? challenge.judge!;
  const publicJudge = pack.judgeById.get(publicId)!.judge as Extract<JudgeJson, { kind: "oi" }>;
  const authoritativeJudge = authoritative.judge as Extract<JudgeJson, { kind: "oi" }>;
  const expectedIds = new Set(authoritativeJudge.cases.map((item) => item.id));
  const submitted = new Set(runs.map((run) => run.caseId));
  if (runs.length !== expectedIds.size || submitted.size !== runs.length ||
    [...expectedIds].some((id) => !submitted.has(id))) {
    throw new HttpError(422, "CLASSIC_JUDGE_MISMATCH", "运行结果必须完整且每个 case 只能提交一次");
  }
  const byId = new Map(runs.map((run) => [run.caseId, run]));
  const result = await judge(async (_stdin, index) => {
    const run = byId.get(authoritativeJudge.cases[index]!.id)!;
    return { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode };
  }, authoritativeJudge);
  const publicById = new Map(publicJudge.cases.map((item) => [item.id, item]));
  const results: ClassicCaseVerdict[] = result.results.map((item) => {
    if (authoritative.sealed) {
      return { caseId: item.id, visibility: "sealed", passed: item.passed, reason: item.reason };
    }
    const publicCase = publicById.get(item.id)!;
    return {
      caseId: item.id, visibility: "public", passed: item.passed, reason: item.reason,
      actual: item.actual, stderr: item.stderr, exitCode: item.exitCode,
      expected: publicCase.expected,
      diff: compareOutput(publicCase.expected, item.actual, publicCase.mode ?? "eol", publicCase.tolerance),
    };
  });
  return { passed: result.passed, score: result.score, results };
}
