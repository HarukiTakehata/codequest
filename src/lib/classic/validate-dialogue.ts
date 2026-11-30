import type { ClassicDialogueJson, ClassicDialogueNode, ClassicVariables } from "./format.ts";
import {
  classicIssue, validateClassicCondition, type ClassicValidationIssue,
} from "./validation-helpers.ts";

export function validateClassicDialogue(
  dialogue: ClassicDialogueJson,
  path: string,
  variables: ClassicVariables,
  levelIds: Set<string>,
  mediaRefs: Set<string>,
  issues: ClassicValidationIssue[],
): void {
  const speakers = new Set<string>();
  for (const speaker of dialogue.speakers) {
    if (speakers.has(speaker.id)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `说话人 id 重复: ${speaker.id}`, "$.speakers"));
    speakers.add(speaker.id);
    if (speaker.portraitMediaId) mediaRefs.add(speaker.portraitMediaId);
  }
  if (dialogue.backgroundMediaId) mediaRefs.add(dialogue.backgroundMediaId);
  const nodes = new Map<string, ClassicDialogueNode>();
  for (const node of dialogue.nodes) {
    if (nodes.has(node.id)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `节点 id 重复: ${node.id}`, "$.nodes"));
    nodes.set(node.id, node);
  }
  if (!nodes.has(dialogue.startNodeId)) {
    issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `起始节点不存在: ${dialogue.startNodeId}`, "$.startNodeId"));
  }
  const edges: Array<{ from: string; to: string; jsonPath: string }> = [];
  const addEdge = (from: string, to: string, jsonPath: string) => {
    if (!nodes.has(to)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `下一节点不存在: ${to}`, jsonPath));
    else edges.push({ from, to, jsonPath });
  };
  for (const [index, node] of dialogue.nodes.entries()) {
    const base = `$.nodes[${index}]`;
    if ("speakerId" in node && node.speakerId && !speakers.has(node.speakerId)) {
      issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `说话人不存在: ${node.speakerId}`, `${base}.speakerId`));
    }
    if (node.type === "line") {
      if (node.voiceMediaId) mediaRefs.add(node.voiceMediaId);
      addEdge(node.id, node.next, `${base}.next`);
    }
    if (node.type === "set") {
      for (const write of node.writes) {
        if (!(write.key in variables)) issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", path, `变量未声明: ${write.key}`, `${base}.writes`));
        else if (write.op !== "set" && (typeof write.value !== "number" || typeof variables[write.key] !== "number")) {
          issues.push(classicIssue("CLASSIC_VARIABLE_INVALID", path, "add/sub 只能用于数字变量和数字值", `${base}.writes`));
        }
      }
      addEdge(node.id, node.next, `${base}.next`);
    }
    if (node.type === "branch") {
      node.cases.forEach((branch, branchIndex) => {
        validateClassicCondition(branch.condition, { variables, levelIds, path, issues }, `${base}.cases[${branchIndex}].condition`);
        addEdge(node.id, branch.next, `${base}.cases[${branchIndex}].next`);
      });
      addEdge(node.id, node.elseNext, `${base}.elseNext`);
    }
    if (node.type === "choice") {
      const optionIds = new Set<string>();
      if (!node.options.some((option) => option.conditions === undefined)) {
        issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, "choice 至少需要一个无条件选项", `${base}.options`));
      }
      for (const [optionIndex, option] of node.options.entries()) {
        if (optionIds.has(option.id)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `选项 id 重复: ${option.id}`, `${base}.options`));
        optionIds.add(option.id);
        option.conditions?.forEach((condition, conditionIndex) => validateClassicCondition(
          condition, { variables, levelIds, path, issues }, `${base}.options[${optionIndex}].conditions[${conditionIndex}]`,
        ));
        addEdge(node.id, option.next, `${base}.options[${optionIndex}].next`);
      }
    }
  }
  validateGraph(dialogue, nodes, edges, path, issues);
}

function validateGraph(
  dialogue: ClassicDialogueJson,
  nodes: Map<string, ClassicDialogueNode>,
  edges: Array<{ from: string; to: string; jsonPath: string }>,
  path: string,
  issues: ClassicValidationIssue[],
): void {
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  const reachable = new Set<string>();
  const queue = [dialogue.startNodeId];
  while (queue.length) {
    const id = queue.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    queue.push(...(outgoing.get(id) ?? []));
  }
  for (const nodeId of nodes.keys()) {
    if (!reachable.has(nodeId)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `孤立节点不可达: ${nodeId}`, "$.nodes"));
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string, stack: string[]) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `对话图存在环: ${[...stack, id].join(" -> ")}`, "$.nodes"));
      return;
    }
    visiting.add(id);
    for (const target of outgoing.get(id) ?? []) visit(target, [...stack, id]);
    visiting.delete(id);
    visited.add(id);
  };
  if (nodes.has(dialogue.startNodeId)) visit(dialogue.startNodeId, []);
}
