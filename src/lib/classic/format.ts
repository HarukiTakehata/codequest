import { z } from "zod";
import { goalSchema } from "../course-format.ts";
import type { ClassicDialogueJson } from "./dialogue-format.ts";
import {
  classicDateTimeSchema, classicIdSchema, classicLangSchema, classicMediaIdSchema,
  classicSemverSchema, classicSlugSchema, classicVariablesSchema, uniqueItems,
} from "./common.ts";
import {
  classicConditionsSchema, classicVariableWritesSchema,
} from "./conditions.ts";

export * from "./common.ts";
export * from "./conditions.ts";
export * from "./dialogue-format.ts";

export const classicChapterSchema = z.object({
  id: classicIdSchema,
  title: z.string().min(1).max(120),
  summary: z.string().max(500).optional(),
}).strict();

export const classicSpeakerSchema = z.object({
  id: classicIdSchema,
  name: z.string().min(1).max(120),
  subtitle: z.string().max(120).optional(),
  portraitMediaId: classicMediaIdSchema.optional(),
}).strict();

export const classicCourseSchema = z.object({
  schemaVersion: z.literal(1),
  courseKind: z.literal("classic"),
  id: classicIdSchema,
  slug: classicSlugSchema,
  title: z.string().min(1).max(120),
  summary: z.string().max(2000),
  langs: z.array(classicLangSchema).min(1).max(5).refine(uniqueItems, "课程语言不得重复"),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]),
  version: classicSemverSchema,
  /** Course-wide authoring switch: learner code editor is replaced by the c2w terminal. */
  c2wMode: z.boolean().default(false),
  /** Project-level speaker registry shared by every dialogue in the pack. */
  speakers: z.array(classicSpeakerSchema).max(32),
  chapters: z.array(classicChapterSchema).min(1).max(50),
  levelOrder: z.array(classicIdSchema).min(1).max(200).refine(uniqueItems, "levelOrder 不得重复"),
  variables: classicVariablesSchema,
  createdAt: classicDateTimeSchema,
  updatedAt: classicDateTimeSchema,
}).strict();

export const classicChallengeRefSchema = z.object({
  challengeId: classicIdSchema,
}).strict();

export const classicCaseVisibilitySchema = z.enum(["public", "title", "hidden"]);
export const classicTestCaseSchema = z.object({
  id: classicIdSchema,
  name: z.string().min(1).max(160),
  stdin: z.string().max(100_000),
  expected: z.string().max(100_000),
  mode: z.enum(["exact", "eol", "ws", "regex-line", "numeric-tol"]).optional(),
  weight: z.number().finite().positive().optional(),
  tolerance: z.number().finite().nonnegative().optional(),
  visibility: classicCaseVisibilitySchema,
}).strict();

/** Final runtime conditions evaluated by the c2w inspector. */
export const classicRuntimeCheckSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file-exists"), path: z.string().min(1).max(500) }).strict(),
  z.object({ kind: z.literal("file-contains"), path: z.string().min(1).max(500), value: z.string().max(2000) }).strict(),
  z.object({ kind: z.literal("file-sha256"), path: z.string().min(1).max(500), sha256: z.string().regex(/^[a-f0-9]{64}$/i) }).strict(),
  z.object({ kind: z.literal("port-listening"), port: z.number().int().min(1).max(65535), protocol: z.enum(["tcp", "udp"]).optional() }).strict(),
  z.object({ kind: z.literal("process-match"), pattern: z.string().min(1).max(500), flags: z.string().max(8).optional() }).strict(),
]);

export const classicRuntimeCheckEntrySchema = z.object({
  id: classicIdSchema,
  name: z.string().min(1).max(160).optional(),
  check: classicRuntimeCheckSchema,
}).strict();

export const classicC2wSchema = z.object({
  /** argv for the per-testcase run; joined into a shell command by the client. */
  command: z.array(z.string().max(500)).min(1).max(64),
  cwd: z.string().max(500).optional(),
  runtimeChecks: z.array(classicRuntimeCheckEntrySchema).max(32)
    .refine((checks) => new Set(checks.map((check) => check.id)).size === checks.length, "runtimeChecks id 不得重复")
    .optional(),
}).strict();

export const classicChallengeSchema = z.object({
  id: classicIdSchema,
  title: z.string().min(1).max(160),
  description: z.string().max(20_000).default(""),
  lang: classicLangSchema,
  mode: z.enum(["code", "term"]).default("code"),
  termMode: z.enum(["script", "explore"]).optional(),
  /** c2w terminal execution + inspector checks; only meaningful when course.c2wMode is on. */
  c2w: classicC2wSchema.optional(),
  template: z.string().max(1_000_000).default(""),
  templates: z.partialRecord(classicLangSchema, z.string().max(1_000_000)).optional(),
  presetFiles: z.record(z.string(), z.string()).default({}),
  goals: z.array(goalSchema).default([]),
  requireAllGoals: z.boolean().default(false),
  hint: z.string().max(2000).optional(),
  testCases: z.array(classicTestCaseSchema).min(1).max(50)
    .refine((cases) => new Set(cases.map((test) => test.id)).size === cases.length, "测试用例 id 不得重复"),
}).strict();

export const classicUnlockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sequential") }).strict(),
  z.object({ kind: z.literal("condition"), conditions: classicConditionsSchema }).strict(),
]);

export const classicRewardsSchema = z.object({
  points: z.number().int().min(0).max(10_000).optional(),
  variables: classicVariableWritesSchema.optional(),
}).strict();

export const classicDialogueRefsSchema = z.object({
  introDialogueId: classicIdSchema.optional(),
  outroDialogueId: classicIdSchema.optional(),
}).strict();

export const classicLevelSchema = z.object({
  schemaVersion: z.literal(1),
  id: classicIdSchema,
  chapterId: classicIdSchema,
  title: z.string().min(1).max(160),
  summary: z.string().max(1000).optional(),
  objective: z.string().min(1).max(2000),
  /** Optional Markdown course document shown to learners below the level brief. */
  teacherContent: z.string().max(20_000).optional(),
  estimatedMinutes: z.number().int().min(1).max(600).optional(),
  /** Omitted for narrative-only levels that have no code challenge. */
  challenge: classicChallengeRefSchema.optional(),
  dialogue: classicDialogueRefsSchema,
  unlock: classicUnlockSchema,
  rewards: classicRewardsSchema,
}).strict();

export interface ClassicCoursePack {
  course: ClassicCourseJson;
  levels: Record<string, ClassicLevelJson>;
  dialogues: Record<string, ClassicDialogueJson>;
  challenges: ClassicChallengeJson[];
}

export type ClassicChapter = z.infer<typeof classicChapterSchema>;
export type ClassicSpeaker = z.infer<typeof classicSpeakerSchema>;
export type ClassicCourseJson = z.infer<typeof classicCourseSchema>;
export type ClassicChallengeRef = z.infer<typeof classicChallengeRefSchema>;
export type ClassicCaseVisibility = z.infer<typeof classicCaseVisibilitySchema>;
export type ClassicTestCaseJson = z.infer<typeof classicTestCaseSchema>;
export type ClassicRuntimeCheckJson = z.infer<typeof classicRuntimeCheckSchema>;
export type ClassicRuntimeCheckEntryJson = z.infer<typeof classicRuntimeCheckEntrySchema>;
export type ClassicC2wJson = z.infer<typeof classicC2wSchema>;
export type ClassicChallengeJson = z.infer<typeof classicChallengeSchema>;
export type ClassicUnlock = z.infer<typeof classicUnlockSchema>;
export type ClassicRewards = z.infer<typeof classicRewardsSchema>;
export type ClassicDialogueRefs = z.infer<typeof classicDialogueRefsSchema>;
export type ClassicLevelJson = z.infer<typeof classicLevelSchema>;

// Keep the condition type reachable from the format facade for API/type consumers.
export type { ClassicCondition } from "./conditions.ts";
