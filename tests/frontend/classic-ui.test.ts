import { describe, expect, it } from "vitest";
import { coursePath, locationForRoute, pathForRoute, routeFromPath } from "../../apps/web/src/router";
import { buildClassicAttemptBody, classicTourStorageKey, isRevisionConflict, nextAttemptAfterVerdict, shouldClearAttempt } from "../../apps/web/src/classic-helpers";

describe("classic learner routes/helpers", () => {
  it("parses and builds classic level deep links", () => {
    expect(routeFromPath("/courses/demo", "?level=l01_hello")).toEqual({ name: "course", courseId: "demo", level: "l01_hello" });
    expect(locationForRoute({ name: "course", courseId: "demo", level: "l01_hello" })).toBe("/courses/demo?level=l01_hello");
    expect(pathForRoute({ name: "course", courseId: "demo", level: "l01_hello" })).toBe(coursePath("demo"));
  });

  it("assembles attempt body with required fields", () => {
    const body = buildClassicAttemptBody({
      attemptId: "att-1",
      detail: { courseVersion: "1.0.0", revision: 3, level: { id: "l1" }, challenge: { id: "ch1" } } as any,
      codeHash: "a".repeat(64),
      introTrace: [{ nodeId: "n1", optionId: "o1" }],
      runs: [{ caseId: "c1", stdout: "ok\n", stderr: "", exitCode: 0 }],
    });
    expect(body).toMatchObject({ attemptId: "att-1", courseVersion: "1.0.0", baseRevision: 3, levelId: "l1", challengeId: "ch1" });
    expect(body.introTrace).toHaveLength(1);
    expect(body.runs[0].caseId).toBe("c1");
  });

  it("handles revision conflict and attempt id lifecycle", () => {
    expect(isRevisionConflict({ code: "REVISION_CONFLICT" })).toBe(true);
    expect(isRevisionConflict({ code: "OTHER" })).toBe(false);
    expect(shouldClearAttempt({ passed: true, outroDialogueId: undefined } as any)).toBe(true);
    expect(shouldClearAttempt({ passed: true, outroDialogueId: "d_out" } as any)).toBe(false);
    expect(nextAttemptAfterVerdict({ passed: false }, "same", () => "new")).toBe("new");
    expect(nextAttemptAfterVerdict({ passed: true }, "same", () => "new")).toBe("same");
  });

  it("uses stable classic tour storage key", () => {
    expect(classicTourStorageKey()).toBe("codequest-tour-classic-v1");
  });
});