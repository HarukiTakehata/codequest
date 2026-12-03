import type { ClassicAttemptVerdict, ClassicLevelDetail } from "./api";
import type { DialogueTraceEntry } from "./components/ClassicDialoguePlayer";

export function buildClassicAttemptBody(args: {
  attemptId: string;
  detail: Pick<ClassicLevelDetail, "courseVersion" | "revision"> & {
    level: { id: string };
    challenge: NonNullable<ClassicLevelDetail["challenge"]>;
  };
  codeHash: string;
  introTrace: DialogueTraceEntry[];
  runs: Array<{ caseId: string; stdout: string; stderr: string; exitCode: number }>;
  checks?: Array<{ checkId: string; passed: boolean }>;
}) {
  return {
    attemptId: args.attemptId,
    courseVersion: args.detail.courseVersion,
    baseRevision: args.detail.revision,
    levelId: args.detail.level.id,
    challengeId: args.detail.challenge.id,
    codeHash: args.codeHash,
    introTrace: args.introTrace,
    runs: args.runs,
    checks: args.checks ?? [],
  };
}

export function shouldClearAttempt(verdict: Pick<ClassicAttemptVerdict, "passed" | "outroDialogueId">) {
  return verdict.passed && !verdict.outroDialogueId;
}

export function nextAttemptAfterVerdict(verdict: Pick<ClassicAttemptVerdict, "passed">, current: string, makeId: () => string) {
  return verdict.passed ? current : makeId();
}

export function isRevisionConflict(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && (error as any).code === "REVISION_CONFLICT";
}

export function classicTourStorageKey() { return "codequest-tour-classic-v1"; }