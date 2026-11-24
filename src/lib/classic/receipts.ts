import type { ClassicCaseVerdict, ClassicAttemptVerdict } from "./protocol.ts";
import type { ClassicAttemptReceipt } from "./progress-schema.ts";

export function minimalCaseResults(results: ClassicCaseVerdict[]): ClassicAttemptReceipt["verdict"]["results"] {
  return results.map(({ caseId, visibility, passed, reason }) => ({ caseId, visibility, passed, reason }));
}

export function receiptVerdict(receipt: ClassicAttemptReceipt): ClassicAttemptVerdict {
  return {
    attemptId: receipt.attemptId,
    passed: receipt.passed,
    score: receipt.score,
    results: receipt.verdict.results,
    ...(receipt.verdict.checks ? { checks: receipt.verdict.checks } : {}),
    ...(receipt.completionId ? { completionId: receipt.completionId } : {}),
    ...(receipt.outroDialogueId ? { outroDialogueId: receipt.outroDialogueId } : {}),
    createdAt: receipt.createdAt,
  };
}
