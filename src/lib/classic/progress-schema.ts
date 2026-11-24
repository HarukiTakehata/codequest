import { z } from "zod";
import {
  classicDateTimeSchema, classicDialogueTraceSchema, classicIdSchema, classicSemverSchema,
  classicVariablesSchema,
} from "./format.ts";
import { classicFailureReasonSchema } from "./protocol.ts";

const uuid = z.uuid();
const codeHash = z.string().regex(/^[a-f0-9]{64}$/);
export const classicLevelStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("locked") }).strict(),
  z.object({
    status: z.literal("in_progress"), attemptCount: z.number().int().nonnegative(),
    lastAttemptId: uuid.optional(),
  }).strict(),
  z.object({
    status: z.literal("awaiting_outro"), completionId: uuid, attemptId: uuid.optional(),
    score: z.number().int().min(0).max(100), attemptCount: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    status: z.literal("completed"), passedAt: classicDateTimeSchema,
    bestScore: z.number().int().min(0).max(100), attemptCount: z.number().int().nonnegative(),
    fingerprint: codeHash, lastAttemptId: uuid.optional(), completionId: uuid.optional(),
  }).strict(),
]);

const classicCaseVerdictSchema = z.object({
  caseId: classicIdSchema, visibility: z.enum(["public", "title", "hidden"]), passed: z.boolean(),
  reason: classicFailureReasonSchema,
}).strict();

export const classicAttemptReceiptSchema = z.object({
  attemptId: uuid,
  levelId: classicIdSchema,
  challengeId: classicIdSchema,
  codeHash,
  courseVersion: classicSemverSchema,
  passed: z.boolean(),
  score: z.number().int().min(0).max(100),
  completionId: uuid.optional(),
  outroDialogueId: classicIdSchema.optional(),
  createdAt: classicDateTimeSchema,
  verdict: z.object({
    passed: z.boolean(), score: z.number().int().min(0).max(100),
    results: z.array(classicCaseVerdictSchema).max(50),
    checks: z.array(z.object({ checkId: classicIdSchema, passed: z.boolean() }).strict()).max(32).optional(),
  }).strict(),
}).strict();

export const classicPendingCompletionSchema = z.object({
  levelId: classicIdSchema,
  attemptId: uuid.optional(),
  score: z.number().int().min(0).max(100),
  variables: classicVariablesSchema,
  createdAt: classicDateTimeSchema,
}).strict();

export const classicProgressSchema = z.object({
  engine: z.literal("classic"),
  course_id: classicIdSchema,
  course_version: classicSemverSchema,
  revision: z.number().int().nonnegative(),
  current_level_id: classicIdSchema.optional(),
  levels: z.record(classicIdSchema, classicLevelStateSchema),
  variables: classicVariablesSchema,
  points: z.number().int().nonnegative(),
  dialogueCheckpoints: z.record(z.string().max(128), z.object({
    levelId: classicIdSchema, dialogueId: classicIdSchema, nodeId: classicIdSchema,
    trace: classicDialogueTraceSchema,
  }).strict()),
  attemptReceipts: z.record(uuid, classicAttemptReceiptSchema)
    .refine((value) => Object.keys(value).length <= 50, "attempt 回执最多保留 50 条"),
  pendingCompletions: z.record(uuid, classicPendingCompletionSchema),
  updated_at: classicDateTimeSchema,
}).strict();

export type ClassicLevelStatus = ClassicLevelState["status"];
export type ClassicLevelState = z.infer<typeof classicLevelStateSchema>;
export type ClassicAttemptReceipt = z.infer<typeof classicAttemptReceiptSchema>;
export type ClassicPendingCompletion = z.infer<typeof classicPendingCompletionSchema>;
export type ClassicProgressData = z.infer<typeof classicProgressSchema>;
