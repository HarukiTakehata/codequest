import { z } from "zod";
import type { ChallengeJson, JudgeJson } from "../course-format.ts";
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
  publicJudgeId: classicIdSchema.optional(),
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
  estimatedMinutes: z.number().int().min(1).max(600).optional(),
  challenge: classicChallengeRefSchema,
  dialogue: classicDialogueRefsSchema,
  unlock: classicUnlockSchema,
  rewards: classicRewardsSchema,
}).strict();

export interface ClassicCoursePack {
  course: ClassicCourseJson;
  levels: Record<string, ClassicLevelJson>;
  dialogues: Record<string, ClassicDialogueJson>;
  challenges: ChallengeJson[];
  judges: JudgeJson[];
}

export type ClassicChapter = z.infer<typeof classicChapterSchema>;
export type ClassicSpeaker = z.infer<typeof classicSpeakerSchema>;
export type ClassicCourseJson = z.infer<typeof classicCourseSchema>;
export type ClassicChallengeRef = z.infer<typeof classicChallengeRefSchema>;
export type ClassicUnlock = z.infer<typeof classicUnlockSchema>;
export type ClassicRewards = z.infer<typeof classicRewardsSchema>;
export type ClassicDialogueRefs = z.infer<typeof classicDialogueRefsSchema>;
export type ClassicLevelJson = z.infer<typeof classicLevelSchema>;

// Keep the condition type reachable from the format facade for API/type consumers.
export type { ClassicCondition } from "./conditions.ts";
