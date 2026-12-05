export type DialoguePlaybackMode = "manual" | "auto";
export type DialoguePlaybackPhase = "entering" | "typing" | "ready" | "exiting";

export interface DialogueTraceEntry {
  nodeId: string;
  optionId: string;
}

export interface DialoguePlaybackOption {
  id: string;
  text: string;
  conditions?: unknown[];
  next: string;
}

export interface DialoguePlaybackNode {
  id: string;
  type: "line" | "choice" | "branch" | "set" | "end";
  speakerId?: string;
  text?: string;
  prompt?: string;
  voiceMediaId?: string;
  next?: string;
  elseNext?: string;
  options?: DialoguePlaybackOption[];
  cases?: Array<{ condition: unknown; next: string }>;
  writes?: Array<{ key: string; op: string; value: unknown }>;
}

export interface DialoguePlaybackSpeaker {
  id: string;
  name: string;
  subtitle?: string;
  portraitMediaId?: string;
}

export interface DialoguePlaybackDialogue {
  id?: string;
  title?: string;
  startNodeId: string;
  typewriter: { enabled: boolean; charsPerSecond: number; autoAdvanceMs: number };
  nodes: DialoguePlaybackNode[];
}

export interface DialoguePlaybackTarget {
  nodeId: string;
  variables: Record<string, unknown>;
  trace: DialogueTraceEntry[];
  done: boolean;
}

export class DialoguePlaybackError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function evaluatePlaybackCondition(
  condition: unknown,
  variables: Record<string, unknown>,
  isCompleted: (levelId: string) => boolean,
): boolean {
  if (!isRecord(condition)) return false;
  if (condition.kind === "levelPassed") return isCompleted(String(condition.levelId));
  if (condition.kind === "all") {
    return Array.isArray(condition.conditions) && condition.conditions.every((item) => evaluatePlaybackCondition(item, variables, isCompleted));
  }
  if (condition.kind === "any") {
    return Array.isArray(condition.conditions) && condition.conditions.some((item) => evaluatePlaybackCondition(item, variables, isCompleted));
  }
  if (condition.kind === "not") return !evaluatePlaybackCondition(condition.condition, variables, isCompleted);
  if (condition.kind !== "var" || typeof condition.key !== "string") return false;

  const current = variables[condition.key];
  const expected = condition.value;
  if (typeof current !== typeof expected) return false;
  if (condition.op === "eq") return current === expected;
  if (condition.op === "ne" || condition.op === "neq") return current !== expected;
  if (typeof current !== "number" || typeof expected !== "number") return false;
  if (condition.op === "gt") return current > expected;
  if (condition.op === "gte") return current >= expected;
  if (condition.op === "lt") return current < expected;
  if (condition.op === "lte") return current <= expected;
  return false;
}

export function applyPlaybackWrites(
  variables: Record<string, unknown>,
  writes: NonNullable<DialoguePlaybackNode["writes"]>,
): Record<string, unknown> {
  const next = { ...variables };
  for (const write of writes) {
    if (!Object.prototype.hasOwnProperty.call(next, write.key)) {
      throw new DialoguePlaybackError(`变量未声明: ${write.key}`);
    }
    if (write.op === "set") {
      next[write.key] = write.value;
      continue;
    }
    if (write.op !== "add" && write.op !== "sub") throw new DialoguePlaybackError(`未知变量操作: ${write.op}`);
    const current = next[write.key];
    if (typeof current !== "number" || typeof write.value !== "number") {
      throw new DialoguePlaybackError(`add/sub 只能用于数字变量: ${write.key}`);
    }
    const value = write.op === "add" ? current + write.value : current - write.value;
    if (!Number.isFinite(value) || value < -1_000_000_000 || value > 1_000_000_000) {
      throw new DialoguePlaybackError(`变量写入超出范围: ${write.key}`);
    }
    next[write.key] = value;
  }
  return next;
}

export function visiblePlaybackOptions(
  node: DialoguePlaybackNode,
  variables: Record<string, unknown>,
  isCompleted: (levelId: string) => boolean,
): DialoguePlaybackOption[] {
  if (node.type !== "choice") return [];
  return (node.options ?? []).filter((option) => !option.conditions
    || option.conditions.every((condition) => evaluatePlaybackCondition(condition, variables, isCompleted)));
}

export function resolvePlaybackTarget(
  dialogue: DialoguePlaybackDialogue,
  startId: string | undefined,
  variables: Record<string, unknown>,
  trace: DialogueTraceEntry[],
  isCompleted: (levelId: string) => boolean,
): DialoguePlaybackTarget {
  const nodes = new Map(dialogue.nodes.map((node) => [node.id, node]));
  let node = startId ? nodes.get(startId) : undefined;
  let nextVariables = { ...variables };
  let steps = 0;

  while (node) {
    steps += 1;
    if (steps > dialogue.nodes.length + 1) throw new DialoguePlaybackError("对话轨迹形成循环或过长");
    if (node.type === "end") return { nodeId: node.id, variables: nextVariables, trace, done: true };
    if (node.type === "line" || node.type === "choice") {
      return { nodeId: node.id, variables: nextVariables, trace, done: false };
    }
    if (node.type === "set") {
      nextVariables = applyPlaybackWrites(nextVariables, node.writes ?? []);
      node = node.next ? nodes.get(node.next) : undefined;
      continue;
    }
    const branch = node.cases?.find((item) => evaluatePlaybackCondition(item.condition, nextVariables, isCompleted));
    node = nodes.get(branch?.next ?? node.elseNext ?? "");
  }

  throw new DialoguePlaybackError("对话引用了不存在的节点");
}

/**
 * Skips the contiguous guided line segment that starts after `startId`.
 * Invisible set/branch nodes are resolved by `resolvePlaybackTarget`; traversal stops at the
 * first line/choice/end that is no longer part of the guide segment.
 */
export function resolveGuideSkipTarget(
  dialogue: DialoguePlaybackDialogue,
  startId: string | undefined,
  variables: Record<string, unknown>,
  trace: DialogueTraceEntry[],
  isCompleted: (levelId: string) => boolean,
  isGuideNode: (node: DialoguePlaybackNode) => boolean,
): DialoguePlaybackTarget {
  const nodes = new Map(dialogue.nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  let target = resolvePlaybackTarget(dialogue, startId, variables, trace, isCompleted);
  while (!target.done) {
    const node = nodes.get(target.nodeId);
    if (!node || node.type !== "line" || !isGuideNode(node)) break;
    if (visited.has(node.id)) throw new DialoguePlaybackError("引导片段形成循环");
    visited.add(node.id);
    target = resolvePlaybackTarget(dialogue, node.next, target.variables, target.trace, isCompleted);
  }
  return target;
}

export function dialogueText(node: DialoguePlaybackNode | undefined): string {
  if (node?.type === "line") return node.text ?? "";
  if (node?.type === "choice") return node.prompt ?? "";
  return "";
}
