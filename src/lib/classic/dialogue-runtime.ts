import {
  evaluateCondition, type ClassicDialogueJson, type ClassicDialogueTrace,
  type ClassicVariables, type ClassicVariableWrite,
} from "./format.ts";

export class ClassicDialogueError extends Error {
  readonly code = "CLASSIC_DIALOGUE_INVALID";
}

export function applyClassicVariableWrites(
  variables: ClassicVariables,
  writes: ClassicVariableWrite[],
): ClassicVariables {
  const next = { ...variables };
  for (const write of writes) {
    if (!Object.prototype.hasOwnProperty.call(next, write.key)) {
      throw new ClassicDialogueError(`变量未声明: ${write.key}`);
    }
    if (write.op === "set") next[write.key] = write.value;
    else {
      const current = next[write.key];
      if (typeof current !== "number" || typeof write.value !== "number") {
        throw new ClassicDialogueError(`add/sub 只能用于数字变量: ${write.key}`);
      }
      const value = write.op === "add" ? current + write.value : current - write.value;
      if (!Number.isFinite(value) || value < -1_000_000_000 || value > 1_000_000_000) {
        throw new ClassicDialogueError(`变量写入超出范围: ${write.key}`);
      }
      next[write.key] = value;
    }
  }
  return next;
}

export function replayClassicDialogue(
  dialogue: ClassicDialogueJson,
  initial: ClassicVariables,
  trace: ClassicDialogueTrace,
  isCompleted: (levelId: string) => boolean,
): ClassicVariables {
  const nodes = new Map(dialogue.nodes.map((node) => [node.id, node]));
  let node = nodes.get(dialogue.startNodeId);
  let variables = { ...initial };
  let traceIndex = 0;
  let steps = 0;
  while (node) {
    steps += 1;
    if (steps > dialogue.nodes.length + 1) throw new ClassicDialogueError("对话轨迹形成循环或过长");
    if (node.type === "end") {
      if (traceIndex !== trace.length) throw new ClassicDialogueError("对话结束后仍有多余选项轨迹");
      return variables;
    }
    if (node.type === "line") node = nodes.get(node.next);
    else if (node.type === "set") {
      variables = applyClassicVariableWrites(variables, node.writes);
      node = nodes.get(node.next);
    } else if (node.type === "branch") {
      const branch = node.cases.find((item) => evaluateCondition(item.condition, variables, isCompleted));
      node = nodes.get(branch?.next ?? node.elseNext);
    } else {
      const step = trace[traceIndex++];
      if (!step || step.nodeId !== node.id) throw new ClassicDialogueError(`缺少或错位的选项轨迹: ${node.id}`);
      const option = node.options.find((item) => item.id === step.optionId);
      if (!option) throw new ClassicDialogueError(`未知选项: ${step.optionId}`);
      const visible = !option.conditions || option.conditions.every((condition) => evaluateCondition(condition, variables, isCompleted));
      if (!visible) throw new ClassicDialogueError(`选项当前不可见: ${step.optionId}`);
      node = nodes.get(option.next);
    }
    if (!node) throw new ClassicDialogueError("对话轨迹引用了不存在的节点");
  }
  throw new ClassicDialogueError("对话未到达 end 节点");
}
