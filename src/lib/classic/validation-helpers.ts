import type { z } from "zod";
import type { ClassicPrimitive, ClassicVariables } from "./common.ts";
import { conditionDepth, type ClassicCondition } from "./conditions.ts";

export interface ClassicValidationIssue {
  code: string;
  path: string;
  jsonPath?: string;
  message: string;
}

export function classicIssue(
  code: string, path: string, message: string, jsonPath?: string,
): ClassicValidationIssue {
  return { code, path, message, ...(jsonPath ? { jsonPath } : {}) };
}

export function classicZodIssues(
  error: z.ZodError, path: string, code = "CLASSIC_SCHEMA_INVALID",
): ClassicValidationIssue[] {
  return error.issues.map((item) => classicIssue(
    code, path, item.message, item.path.length ? `$.${item.path.join(".")}` : "$",
  ));
}

export function parseClassicJson(
  files: Record<string, string>, path: string, issues: ClassicValidationIssue[],
): unknown | null {
  try { return JSON.parse(files[path]!) as unknown; }
  catch { issues.push(classicIssue("INVALID_JSON", path, "JSON 无法解析", "$")); return null; }
}

export function mediaIdFromPackagePath(path: string): string {
  return path.replace(/^(?:media|sounds)\//, "").replace(/\.[^.]+$/, "");
}

interface ConditionContext {
  variables: ClassicVariables;
  levelIds: Set<string>;
  path: string;
  issues: ClassicValidationIssue[];
}

export function validateClassicCondition(
  condition: ClassicCondition, context: ConditionContext, jsonPath: string, depth = 1,
): void {
  if (depth > 8 || conditionDepth(condition) > 8) {
    context.issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", context.path, "条件嵌套超过 8 层", jsonPath));
  }
  if (condition.kind === "levelPassed") {
    if (!context.levelIds.has(condition.levelId)) {
      context.issues.push(classicIssue("CLASSIC_UNLOCK_INVALID", context.path, `levelPassed 引用不存在: ${condition.levelId}`, `${jsonPath}.levelId`));
    }
    return;
  }
  if (condition.kind === "all" || condition.kind === "any") {
    condition.conditions.forEach((child, index) => validateClassicCondition(child, context, `${jsonPath}.conditions[${index}]`, depth + 1));
    return;
  }
  if (condition.kind === "not") {
    validateClassicCondition(condition.condition, context, `${jsonPath}.condition`, depth + 1);
    return;
  }
  if (!(condition.key in context.variables)) {
    context.issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", context.path, `变量未声明: ${condition.key}`, `${jsonPath}.key`));
    return;
  }
  const current = context.variables[condition.key] as ClassicPrimitive;
  if (["gt", "gte", "lt", "lte"].includes(condition.op) &&
    (typeof current !== "number" || typeof condition.value !== "number")) {
    context.issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", context.path, "大小比较只能用于数字变量和数字值", jsonPath));
  }
}
