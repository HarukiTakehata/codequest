import { z } from "zod";
import {
  classicDialogueTraceSchema, classicIdSchema, classicSemverSchema,
} from "./format.ts";
import type { ClassicProgressData } from "./progress-schema.ts";

const maxOutputBytes = 1024 * 1024;
const encoder = new TextEncoder();
export const classicAttemptRunSchema = z.object({
  caseId: classicIdSchema,
  stdout: z.string().max(maxOutputBytes),
  stderr: z.string().max(maxOutputBytes),
  exitCode: z.number().int().min(0).max(255),
}).strict();

export const classicAttemptRequestSchema = z.object({
  attemptId: z.uuid(),
  courseVersion: classicSemverSchema,
  baseRevision: z.number().int().nonnegative(),
  levelId: classicIdSchema,
  challengeId: classicIdSchema,
  codeHash: z.string().regex(/^[a-f0-9]{64}$/, "codeHash 必须是 SHA-256 十六进制摘要"),
  introTrace: classicDialogueTraceSchema,
  runs: z.array(classicAttemptRunSchema).min(1).max(50),
}).strict().refine((value) => value.runs.reduce((sum, run) =>
  sum + encoder.encode(run.stdout).byteLength + encoder.encode(run.stderr).byteLength, 0) <= 4 * maxOutputBytes,
"一次 attempt 的 stdout/stderr 总计不能超过 4 MiB");

export const classicCompletionRequestSchema = z.object({
  completionId: z.uuid(),
  baseRevision: z.number().int().nonnegative(),
  outroTrace: classicDialogueTraceSchema.optional(),
}).strict();

export const classicFailureReasonSchema = z.enum(["ok", "output", "stderr", "timeout", "missing"]);
export const classicDiffLineSchema = z.object({
  line: z.number().int().positive(), expected: z.string(), actual: z.string(),
}).strict();

export interface ClassicSealedCaseVerdict {
  caseId: string;
  visibility: "sealed";
  passed: boolean;
  reason: z.infer<typeof classicFailureReasonSchema>;
}

export interface ClassicPublicCaseVerdict extends Omit<ClassicSealedCaseVerdict, "visibility"> {
  visibility: "public";
  actual?: string;
  stderr?: string;
  exitCode?: number;
  expected?: string;
  diff?: z.infer<typeof classicDiffLineSchema>[];
}

export type ClassicCaseVerdict = ClassicPublicCaseVerdict | ClassicSealedCaseVerdict;
export type ClassicFailureReason = z.infer<typeof classicFailureReasonSchema>;
export type ClassicAttemptRequest = z.infer<typeof classicAttemptRequestSchema>;
export type ClassicAttemptRun = z.infer<typeof classicAttemptRunSchema>;
export type ClassicCompletionRequest = z.infer<typeof classicCompletionRequestSchema>;

export interface ClassicAttemptVerdict {
  attemptId: string;
  passed: boolean;
  score: number;
  results: ClassicCaseVerdict[];
  completionId?: string;
  outroDialogueId?: string;
  createdAt: string;
}

export interface ClassicVerdict extends ClassicAttemptVerdict {
  progress: ClassicProgressData;
}

export interface ClassicCompletionResult {
  completionId: string;
  levelId: string;
  completedAt: string;
}
