import type { RunLimits } from "./host.js";
import { arr, fail, id, int, isObject, key, keys, oneOf, primitive } from "./guards.js";
import type { Condition } from "./types.js";

export function validateCondition(
  raw: unknown, path: string, depth: number, limits: RunLimits, seen: WeakSet<object>,
): Condition {
  if (depth > Math.min(8, limits.maxDepth)) fail("LIMIT_DEPTH", "条件嵌套超过上限", path);
  if (!isObject(raw)) fail("INVALID_FIELD", "条件必须是对象", path);
  if (seen.has(raw)) fail("CYCLIC_EVENT", "条件存在循环引用", path);
  seen.add(raw);
  try {
    const kind = oneOf(raw.kind, `${path}.kind`, ["var", "hasItem", "questIs", "all", "any", "not"] as const);
    if (kind === "var") {
      keys(raw, ["kind", "key", "op", "value"], path);
      return {
        kind,
        key: key(raw.key, `${path}.key`),
        op: oneOf(raw.op, `${path}.op`, ["eq", "ne", "gt", "gte", "lt", "lte"] as const),
        value: primitive(raw.value, `${path}.value`),
      };
    }
    if (kind === "hasItem") {
      keys(raw, ["kind", "itemId", "quantity"], path);
      return {
        kind,
        itemId: id(raw.itemId, `${path}.itemId`),
        ...(raw.quantity !== undefined ? { quantity: int(raw.quantity, `${path}.quantity`, 1) } : {}),
      };
    }
    if (kind === "questIs") {
      keys(raw, ["kind", "questId", "step"], path);
      return { kind, questId: id(raw.questId, `${path}.questId`), step: int(raw.step, `${path}.step`, 0) };
    }
    if (kind === "not") {
      keys(raw, ["kind", "condition"], path);
      return { kind, condition: validateCondition(raw.condition, `${path}.condition`, depth + 1, limits, seen) };
    }
    keys(raw, ["kind", "conditions"], path);
    return {
      kind,
      conditions: arr(raw.conditions, `${path}.conditions`).map((item, index) =>
        validateCondition(item, `${path}.conditions[${index}]`, depth + 1, limits, seen)),
    };
  } finally {
    seen.delete(raw);
  }
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function compare(op: string, left: unknown, right: unknown): boolean {
  const equal = left === right;
  if (op === "eq") return equal;
  if (op === "ne") return !equal;
  const l = asNumber(left);
  const r = asNumber(right);
  if (l !== null && r !== null) {
    if (op === "gt") return l > r;
    if (op === "gte") return l >= r;
    if (op === "lt") return l < r;
    return l <= r;
  }
  if (typeof left === "string" && typeof right === "string") {
    if (op === "gt") return left > right;
    if (op === "gte") return left >= right;
    if (op === "lt") return left < right;
    return left <= right;
  }
  return false;
}
