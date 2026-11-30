/** Editor-facing classic validation: delegates to the same pure validator as the Worker. */
import { validateClassicPack } from "../../../../src/lib/classic/validate";
import type { ValidationIssue } from "../model/types";
import { serializeClassic } from "./serialize";
import type { ClassicDocument } from "./model";

const HINTS: Record<string, string> = {
  CLASSIC_SCHEMA_INVALID: "按 schema 修正字段；未知字段会被拒绝。",
  CLASSIC_LEVEL_ORDER_INVALID: "确保 levelOrder 与 classic/levels/ 下的文件一一对应。",
  CLASSIC_DIALOGUE_GRAPH_INVALID: "修正节点跳转、说话人与起点；对话必须无环且全部可达。",
  CLASSIC_VARIABLE_INVALID: "先在课程信息中声明变量，再在条件或写入中引用。",
  CLASSIC_UNLOCK_INVALID: "条件解锁至少包含一个 levelPassed 条件。",
  CLASSIC_JUDGE_MISMATCH: "检查挑战引用的判题与公开判题配对。",
  CHALLENGE_INVALID: "从现有挑战文件选择引用，或导入合法挑战配置。",
  JUDGE_INVALID: "导入合法 OI 判题配置；sealed 判题必须放在 sealed/judges/。",
  INVALID_JSON: "修正 JSON 语法后重试。",
};

/** Server validator and this function share `src/lib/classic`; the UI only maps issue shape. */
export function validateClassicDocument(doc: ClassicDocument): ValidationIssue[] {
  const result = validateClassicPack(serializeClassic(doc));
  return result.issues.map((issue) => ({
    code: issue.code,
    severity: "error",
    path: issue.path,
    jsonPath: issue.jsonPath,
    message: issue.message,
    hint: HINTS[issue.code] ?? "修正对应文件后重新校验。",
    docUrl: "/docs/guide/classic",
  }));
}
