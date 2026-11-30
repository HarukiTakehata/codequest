import { z } from "zod";
import { classicIdSchema, classicMediaIdSchema } from "./common.ts";
import {
  classicConditionsSchema, classicConditionSchema, classicVariableWritesSchema,
} from "./conditions.ts";

export const classicSpeakerSchema = z.object({
  id: classicIdSchema,
  name: z.string().min(1).max(120),
  subtitle: z.string().max(120).optional(),
  portraitMediaId: classicMediaIdSchema.optional(),
}).strict();

export const classicTypewriterSchema = z.object({
  enabled: z.boolean(),
  charsPerSecond: z.number().int().min(5).max(120),
  autoAdvanceMs: z.union([z.literal(0), z.number().int().min(500).max(10_000)]),
}).strict();

export const classicChoiceOptionSchema = z.object({
  id: classicIdSchema,
  text: z.string().min(1).max(500),
  conditions: classicConditionsSchema.optional(),
  next: classicIdSchema,
}).strict();

export const classicGuideTargetSchema = z.enum(["levels", "level", "dialogue", "judge"]);
export const classicGuideStepSchema = z.object({
  target: classicGuideTargetSchema,
  title: z.string().max(120).optional(),
}).strict();

export const classicDialogueNodeSchema = z.discriminatedUnion("type", [
  z.object({
    id: classicIdSchema, type: z.literal("line"), speakerId: classicIdSchema.optional(),
    text: z.string().min(1).max(4000), voiceMediaId: classicMediaIdSchema.optional(), next: classicIdSchema,
    guide: classicGuideStepSchema.optional(),
  }).strict(),
  z.object({
    id: classicIdSchema, type: z.literal("choice"), speakerId: classicIdSchema.optional(),
    prompt: z.string().min(1).max(1000),
    options: z.array(classicChoiceOptionSchema).min(1).max(9),
  }).strict(),
  z.object({
    id: classicIdSchema, type: z.literal("branch"),
    cases: z.array(z.object({
      condition: classicConditionSchema, next: classicIdSchema,
    }).strict()).min(1).max(32),
    elseNext: classicIdSchema,
  }).strict(),
  z.object({
    id: classicIdSchema, type: z.literal("set"),
    writes: classicVariableWritesSchema, next: classicIdSchema,
  }).strict(),
  z.object({ id: classicIdSchema, type: z.literal("end") }).strict(),
]);

export const classicDialogueSchema = z.object({
  schemaVersion: z.literal(1),
  id: classicIdSchema,
  title: z.string().min(1).max(120),
  startNodeId: classicIdSchema,
  speakers: z.array(classicSpeakerSchema).max(32),
  backgroundMediaId: classicMediaIdSchema.optional(),
  typewriter: classicTypewriterSchema,
  nodes: z.array(classicDialogueNodeSchema).min(1).max(200),
}).strict();

export const classicDialogueTraceStepSchema = z.object({
  nodeId: classicIdSchema,
  optionId: classicIdSchema,
}).strict();
export const classicDialogueTraceSchema = z.array(classicDialogueTraceStepSchema).max(200);

export type ClassicSpeaker = z.infer<typeof classicSpeakerSchema>;
export type ClassicTypewriter = z.infer<typeof classicTypewriterSchema>;
export type ClassicGuideTarget = z.infer<typeof classicGuideTargetSchema>;
export type ClassicGuideStep = z.infer<typeof classicGuideStepSchema>;
export type ClassicDialogueNode = z.infer<typeof classicDialogueNodeSchema>;
export type ClassicDialogueJson = z.infer<typeof classicDialogueSchema>;
export type ClassicDialogueTraceStep = z.infer<typeof classicDialogueTraceStepSchema>;
export type ClassicDialogueTrace = z.infer<typeof classicDialogueTraceSchema>;
