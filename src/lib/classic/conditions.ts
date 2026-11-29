import { z } from "zod";
import {
  classicIdSchema, classicPrimitiveSchema, classicVarKeySchema, type ClassicPrimitive,
} from "./common.ts";

export type ClassicCondition =
  | { kind: "var"; key: string; op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte"; value: ClassicPrimitive }
  | { kind: "levelPassed"; levelId: string }
  | { kind: "all"; conditions: ClassicCondition[] }
  | { kind: "any"; conditions: ClassicCondition[] }
  | { kind: "not"; condition: ClassicCondition };

export const classicConditionSchema: z.ZodType<ClassicCondition> = z.lazy(() => z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("var"), key: classicVarKeySchema,
    op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]), value: classicPrimitiveSchema,
  }).strict(),
  z.object({ kind: z.literal("levelPassed"), levelId: classicIdSchema }).strict(),
  z.object({
    kind: z.literal("all"),
    conditions: z.array(classicConditionSchema).min(1).max(32),
  }).strict(),
  z.object({
    kind: z.literal("any"),
    conditions: z.array(classicConditionSchema).min(1).max(32),
  }).strict(),
  z.object({ kind: z.literal("not"), condition: classicConditionSchema }).strict(),
]));

export const classicConditionsSchema = z.array(classicConditionSchema).min(1).max(32);
export const classicVariableWriteSchema = z.object({
  key: classicVarKeySchema,
  op: z.enum(["set", "add", "sub"]),
  value: classicPrimitiveSchema,
}).strict();
export const classicVariableWritesSchema = z.array(classicVariableWriteSchema).min(1).max(32);

export type ClassicVariableWrite = z.infer<typeof classicVariableWriteSchema>;

export function conditionDepth(condition: ClassicCondition): number {
  if (condition.kind === "all" || condition.kind === "any") {
    return 1 + Math.max(0, ...condition.conditions.map(conditionDepth));
  }
  if (condition.kind === "not") return 1 + conditionDepth(condition.condition);
  return 1;
}

export function containsLevelPassed(condition: ClassicCondition): boolean {
  if (condition.kind === "levelPassed") return true;
  if (condition.kind === "all" || condition.kind === "any") return condition.conditions.some(containsLevelPassed);
  return condition.kind === "not" && containsLevelPassed(condition.condition);
}

export function evaluateCondition(
  condition: ClassicCondition,
  variables: Record<string, ClassicPrimitive>,
  isCompleted: (levelId: string) => boolean,
): boolean {
  if (condition.kind === "levelPassed") return isCompleted(condition.levelId);
  if (condition.kind === "all") return condition.conditions.every((item) => evaluateCondition(item, variables, isCompleted));
  if (condition.kind === "any") return condition.conditions.some((item) => evaluateCondition(item, variables, isCompleted));
  if (condition.kind === "not") return !evaluateCondition(condition.condition, variables, isCompleted);
  const current = variables[condition.key];
  if (typeof current !== typeof condition.value) return false;
  if (condition.op === "eq") return current === condition.value;
  if (condition.op === "ne") return current !== condition.value;
  if (typeof current !== "number" || typeof condition.value !== "number") return false;
  if (condition.op === "gt") return current > condition.value;
  if (condition.op === "gte") return current >= condition.value;
  if (condition.op === "lt") return current < condition.value;
  return current <= condition.value;
}
