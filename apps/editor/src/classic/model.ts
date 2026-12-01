/** Pure model for classic (non-RPGJS) courses. No DOM/React APIs. */
import type {
  ClassicCondition, ClassicCourseJson, ClassicDialogueJson, ClassicDialogueNode,
  ClassicLang, ClassicLevelJson, ClassicPrimitive, ClassicSpeaker, ClassicVariableWrite,
} from "../../../../src/lib/classic/format";

export type ClassicTab = "course" | "levels" | "dialogues" | "issues";

export interface ClassicDocument {
  course: ClassicCourseJson;
  levels: Record<string, ClassicLevelJson>;
  dialogues: Record<string, ClassicDialogueJson>;
  /** Reused classic pack files: challenges/, judges/, sealed/, licenses/, media/, sounds/. */
  files: Record<string, string>;
}

export interface ClassicUi {
  tab: ClassicTab;
  levelId: string | null;
  dialogueId: string | null;
  nodeId: string | null;
  /** Editor-only Markdown notes persisted with the local classic draft. */
  teacherContent?: string;
  /** Explicit event-flow preview selection; falls back to the level intro when absent. */
  previewDialogueId?: string | null;
  previewDialogueRun?: number;
}

export const CLASSIC_LANGS: ClassicLang[] = ["javascript", "python", "cpp", "shell", "java"];
export const CLASSIC_HELP_ANCHOR = "classic";

export function nowIso(): string {
  return new Date().toISOString();
}

export function nextId(prefix: string, used: Iterable<string>): string {
  const taken = new Set(used);
  for (let index = 1; index < 1000; index += 1) {
    const candidate = `${prefix}${String(index).padStart(2, "0")}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${prefix}${Date.now()}`;
}

function starterChallenge(id: string, judgeId: string): string {
  return JSON.stringify({
    id, title: "第一行输出", description: "让 stdout 恰好输出一行 hello。",
    lang: "javascript", mode: "code",
    template: "// TODO: 用 console.log 输出 hello\nconsole.log(\"TODO\");\n",
    judge: judgeId, goals: [], requireAllGoals: false,
  }, null, 2);
}

function starterJudge(id: string): string {
  return JSON.stringify({
    id, kind: "oi", cases: [
      { id: "t1", name: "空输入", stdin: "", expected: "hello\n", mode: "eol" },
    ],
  }, null, 2);
}

const STARTER_LEVEL_ID = "l_intro";
const STARTER_DIALOGUE_ID = "d01_intro";

function starterDialogue(): ClassicDialogueJson {
  return {
    schemaVersion: 1, id: STARTER_DIALOGUE_ID, title: "开场对话", startNodeId: "n1",
    typewriter: { enabled: true, charsPerSecond: 30, autoAdvanceMs: 0 },
    nodes: [
      { id: "n1", type: "line", speakerId: "mentor", text: "欢迎来到 classic 课程。先从输出一行 hello 开始。", next: "n2" },
      { id: "n2", type: "end" },
    ],
  };
}

function starterLevel(judgeId: string, challengeId: string): ClassicLevelJson {
  return {
    schemaVersion: 1, id: STARTER_LEVEL_ID, chapterId: "ch_main",
    title: "第一关：输出 hello", summary: "让程序说出 hello。",
    objective: "使用 console.log 让 stdout 恰好输出一行 hello。",
    estimatedMinutes: 5,
    challenge: { challengeId, publicJudgeId: judgeId },
    dialogue: { introDialogueId: STARTER_DIALOGUE_ID },
    unlock: { kind: "sequential" }, rewards: { points: 10 },
  };
}

export interface StarterClassicOptions {
  /** Stable local course identity so several drafts can coexist in the selector. */
  id?: string;
  slug?: string;
  title?: string;
}

export function createStarterClassic(options: StarterClassicOptions = {}): ClassicDocument {
  const time = nowIso();
  const judgeId = "j_first_public";
  const challengeId = "ch_first";
  const level = starterLevel(judgeId, challengeId);
  const dialogue = starterDialogue();
  const id = options.id?.trim() || "classic-course";
  const course: ClassicCourseJson = {
    schemaVersion: 1, courseKind: "classic", id, slug: options.slug?.trim() || id,
    title: options.title?.trim() || "经典按关课程", summary: "从第一行代码开始的按关挑战。",
    langs: ["javascript"], difficulty: "beginner", version: "1.0.0",
    speakers: [{ id: "mentor", name: "导师" }],
    chapters: [{ id: "ch_main", title: "第一章节" }], levelOrder: [level.id], variables: {},
    createdAt: time, updatedAt: time,
  };
  return {
    course, levels: { [level.id]: level }, dialogues: { [dialogue.id]: dialogue },
    files: {
      [`challenges/${challengeId}.json`]: starterChallenge(challengeId, judgeId),
      [`judges/${judgeId}.json`]: starterJudge(judgeId),
    },
  };
}

function touch(doc: ClassicDocument, patch: Partial<ClassicCourseJson>): ClassicDocument {
  return { ...doc, course: { ...doc.course, ...patch, updatedAt: nowIso() } };
}

export function updateCourse(doc: ClassicDocument, patch: Partial<ClassicCourseJson>): ClassicDocument {
  return touch(doc, patch);
}

export function addChapter(doc: ClassicDocument): ClassicDocument {
  const id = nextId("ch_", doc.course.chapters.map((item) => item.id));
  return touch(doc, { chapters: [...doc.course.chapters, { id, title: `章节 ${doc.course.chapters.length + 1}` }] });
}

export function updateChapter(doc: ClassicDocument, id: string, patch: { id?: string; title?: string; summary?: string }): ClassicDocument {
  const nextId = patch.id && patch.id !== id && !doc.course.chapters.some((chapter) => chapter.id === patch.id) ? patch.id : id;
  const levels = nextId === id ? doc.levels : Object.fromEntries(Object.entries(doc.levels).map(([levelId, level]) => [
    levelId, { ...level, chapterId: level.chapterId === id ? nextId : level.chapterId },
  ]));
  return touch({ ...doc, levels }, {
    chapters: doc.course.chapters.map((chapter) => chapter.id === id ? { ...chapter, ...patch, id: nextId } : chapter),
  });
}

export function removeChapter(doc: ClassicDocument, id: string): ClassicDocument {
  if (doc.course.chapters.length <= 1) return doc;
  return touch(doc, { chapters: doc.course.chapters.filter((chapter) => chapter.id !== id) });
}

export function setVariables(doc: ClassicDocument, variables: ClassicCourseJson["variables"]): ClassicDocument {
  return touch(doc, { variables });
}

function rewireSpeakerId(nodes: ClassicDialogueNode[], from: string, to: string): ClassicDialogueNode[] {
  return nodes.map((node) => "speakerId" in node && node.speakerId === from ? { ...node, speakerId: to || undefined } : node);
}

/** Adds a project-level speaker shared by every dialogue. */
export function addSpeaker(doc: ClassicDocument): ClassicDocument {
  const id = nextId("speaker", doc.course.speakers.map((speaker) => speaker.id));
  return touch(doc, { speakers: [...doc.course.speakers, { id, name: `Speaker ${doc.course.speakers.length + 1}` }] });
}

/** Updates a project-level speaker; renaming an id rewires every dialogue node that references it. */
export function updateSpeaker(doc: ClassicDocument, id: string, patch: { id?: string; name?: string; subtitle?: string; portraitMediaId?: string }): ClassicDocument {
  const speaker = doc.course.speakers.find((item) => item.id === id);
  if (!speaker) return doc;
  const nextSpeakerId = patch.id && patch.id !== id && !doc.course.speakers.some((item) => item.id === patch.id) ? patch.id : id;
  const renamed = nextSpeakerId !== id;
  const next: ClassicSpeaker = {
    id: nextSpeakerId,
    name: patch.name?.trim() || speaker.name,
    subtitle: patch.subtitle !== undefined ? (patch.subtitle.trim() || undefined) : speaker.subtitle,
    portraitMediaId: patch.portraitMediaId !== undefined ? (patch.portraitMediaId.trim() || undefined) : speaker.portraitMediaId,
  };
  const dialogues = renamed
    ? Object.fromEntries(Object.entries(doc.dialogues).map(([dialogueId, dialogue]) => [
      dialogueId, { ...dialogue, nodes: rewireSpeakerId(dialogue.nodes, id, nextSpeakerId) },
    ]))
    : doc.dialogues;
  return {
    ...doc,
    course: {
      ...doc.course,
      speakers: doc.course.speakers.map((item) => item.id === id ? next : item),
      updatedAt: nowIso(),
    },
    dialogues,
  };
}

/** Removes a project-level speaker and clears speakerId on every referencing node. */
export function removeSpeaker(doc: ClassicDocument, id: string): ClassicDocument {
  if (!doc.course.speakers.some((speaker) => speaker.id === id)) return doc;
  const dialogues = Object.fromEntries(Object.entries(doc.dialogues).map(([dialogueId, dialogue]) => [
    dialogueId, { ...dialogue, nodes: rewireSpeakerId(dialogue.nodes, id, "") },
  ]));
  return touch({ ...doc, dialogues }, { speakers: doc.course.speakers.filter((speaker) => speaker.id !== id) });
}

export function referencedIds(doc: ClassicDocument): { challenges: string[]; judges: string[] } {
  const challenges: string[] = [];
  const judges: string[] = [];
  for (const [path, text] of Object.entries(doc.files)) {
    try {
      const value = JSON.parse(text) as { id?: unknown };
      if (typeof value.id !== "string") continue;
      if (path.startsWith("challenges/")) challenges.push(value.id);
      if (path.startsWith("judges/") || path.startsWith("sealed/judges/")) judges.push(value.id);
    } catch { /* invalid files surface in the issue panel */ }
  }
  return { challenges, judges };
}

export function addLevel(doc: ClassicDocument): ClassicDocument {
  const id = nextId("l", doc.course.levelOrder);
  const { challenges, judges } = referencedIds(doc);
  const level: ClassicLevelJson = {
    schemaVersion: 1, id, chapterId: doc.course.chapters[0]?.id ?? "ch_main",
    title: `新关卡 ${id}`, objective: "完成挑战并通过判题。",
    challenge: { challengeId: challenges[0] ?? "", publicJudgeId: judges[0] },
    dialogue: {}, unlock: { kind: "sequential" }, rewards: { points: 10 },
  };
  const updated = touch(doc, { levelOrder: [...doc.course.levelOrder, id] });
  return { ...updated, levels: { ...updated.levels, [id]: level } };
}

export function removeLevel(doc: ClassicDocument, id: string): ClassicDocument {
  const levels = { ...doc.levels };
  delete levels[id];
  return touch({ ...doc, levels }, { levelOrder: doc.course.levelOrder.filter((item) => item !== id) });
}

export function updateLevel(doc: ClassicDocument, id: string, patch: Partial<ClassicLevelJson>): ClassicDocument {
  const level = doc.levels[id];
  if (!level) return doc;
  return { ...doc, levels: { ...doc.levels, [id]: { ...level, ...patch } }, course: { ...doc.course, updatedAt: nowIso() } };
}

export function moveLevel(doc: ClassicDocument, id: string, direction: -1 | 1): ClassicDocument {
  const order = [...doc.course.levelOrder];
  const index = order.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= order.length) return doc;
  [order[index], order[target]] = [order[target]!, order[index]!];
  return touch(doc, { levelOrder: order });
}

export function reorderLevel(doc: ClassicDocument, sourceId: string, targetId: string): ClassicDocument {
  if (sourceId === targetId) return doc;
  const order = [...doc.course.levelOrder];
  const sourceIndex = order.indexOf(sourceId);
  const targetIndex = order.indexOf(targetId);
  if (sourceIndex < 0 || targetIndex < 0) return doc;
  order.splice(sourceIndex, 1);
  order.splice(targetIndex, 0, sourceId);
  return touch(doc, { levelOrder: order });
}

export function reorderDialogue(doc: ClassicDocument, sourceId: string, targetId: string): ClassicDocument {
  if (sourceId === targetId || !doc.dialogues[sourceId] || !doc.dialogues[targetId]) return doc;
  const entries = Object.entries(doc.dialogues);
  const sourceIndex = entries.findIndex(([id]) => id === sourceId);
  const targetIndex = entries.findIndex(([id]) => id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) return doc;
  const [source] = entries.splice(sourceIndex, 1);
  entries.splice(targetIndex, 0, source!);
  return touch({ ...doc, dialogues: Object.fromEntries(entries) }, {});
}

export function addDialogue(doc: ClassicDocument): ClassicDocument {
  const id = nextId("d", Object.keys(doc.dialogues));
  const dialogue: ClassicDialogueJson = {
    schemaVersion: 1, id, title: `新对话 ${id}`, startNodeId: "n1",
    typewriter: { enabled: true, charsPerSecond: 30, autoAdvanceMs: 0 },
    nodes: [
      { id: "n1", type: "line", speakerId: doc.course.speakers[0]?.id, text: "欢迎来到这一关。", next: "n2" },
      { id: "n2", type: "end" },
    ],
  };
  return { ...doc, dialogues: { ...doc.dialogues, [id]: dialogue }, course: { ...doc.course, updatedAt: nowIso() } };
}

export function removeDialogue(doc: ClassicDocument, id: string): ClassicDocument {
  const dialogues = { ...doc.dialogues };
  delete dialogues[id];
  const levels: Record<string, ClassicLevelJson> = {};
  for (const [levelId, level] of Object.entries(doc.levels)) {
    const refs = { ...level.dialogue };
    if (refs.introDialogueId === id) delete refs.introDialogueId;
    if (refs.outroDialogueId === id) delete refs.outroDialogueId;
    levels[levelId] = { ...level, dialogue: refs };
  }
  return { ...doc, dialogues, levels, course: { ...doc.course, updatedAt: nowIso() } };
}

export function updateDialogue(doc: ClassicDocument, id: string, patch: Partial<ClassicDialogueJson>): ClassicDocument {
  const dialogue = doc.dialogues[id];
  if (!dialogue) return doc;
  return {
    ...doc, dialogues: { ...doc.dialogues, [id]: { ...dialogue, ...patch } },
    course: { ...doc.course, updatedAt: nowIso() },
  };
}

export function outgoingTargets(node: ClassicDialogueNode): string[] {
  if (node.type === "line" || node.type === "set") return [node.next];
  if (node.type === "choice") return node.options.map((option) => option.next);
  if (node.type === "branch") return [...node.cases.map((item) => item.next), node.elseNext];
  return [];
}

function retarget(node: ClassicDialogueNode, from: string, to: string): ClassicDialogueNode {
  const swap = (value: string) => value === from ? to : value;
  if (node.type === "line" || node.type === "set") return { ...node, next: swap(node.next) };
  if (node.type === "choice") {
    return { ...node, options: node.options.map((option) => ({ ...option, next: swap(option.next) })) };
  }
  if (node.type === "branch") {
    return {
      ...node, elseNext: swap(node.elseNext),
      cases: node.cases.map((item) => ({ ...item, next: swap(item.next) })),
    };
  }
  return node;
}

export function parsePrimitive(text: string): ClassicPrimitive {
  if (text === "true") return true;
  if (text === "false") return false;
  if (text === "null") return null;
  if (text.trim() !== "" && Number.isFinite(Number(text))) return Number(text);
  return text;
}

export function defaultCondition(doc: ClassicDocument): ClassicCondition {
  const key = Object.keys(doc.course.variables)[0];
  const levelId = doc.course.levelOrder[0];
  if (key !== undefined) return { kind: "var", key, op: "eq", value: doc.course.variables[key]! };
  if (levelId !== undefined) return { kind: "levelPassed", levelId };
  return { kind: "var", key: "", op: "eq", value: true };
}

export function defaultWrite(doc: ClassicDocument): ClassicVariableWrite {
  const key = Object.keys(doc.course.variables)[0] ?? "";
  return { key, op: "set", value: doc.course.variables[key] ?? true };
}

function makeNode(doc: ClassicDocument, type: ClassicDialogueNode["type"], id: string, target: string): ClassicDialogueNode {
  const speakerId = doc.course.speakers[0]?.id;
  if (type === "line") return { id, type, speakerId, text: "新的台词。", next: target };
  if (type === "choice") {
    return { id, type, speakerId, prompt: "请选择：", options: [{ id: "opt1", text: "选项一", next: target }] };
  }
  if (type === "branch") return { id, type, cases: [{ condition: defaultCondition(doc), next: target }], elseNext: target };
  if (type === "set") return { id, type, writes: [defaultWrite(doc)], next: target };
  return { id, type: "end" };
}

export function addNode(doc: ClassicDocument, dialogueId: string, type: ClassicDialogueNode["type"]): ClassicDocument {
  const dialogue = doc.dialogues[dialogueId];
  if (!dialogue || dialogue.nodes.length >= 200) return doc;
  const end = dialogue.nodes.find((node) => node.type === "end");
  const anchor = [...dialogue.nodes].reverse().find((node) => node.type !== "end");
  const oldTarget = anchor ? outgoingTargets(anchor)[0] ?? end?.id ?? "" : dialogue.startNodeId;
  const id = nextId("n", dialogue.nodes.map((node) => node.id));
  const node = makeNode(doc, type, id, oldTarget);
  const nodes = dialogue.nodes.map((item) => anchor ? retarget(item, oldTarget, id) : item);
  const endIndex = nodes.findIndex((item) => item.type === "end");
  if (endIndex >= 0) nodes.splice(endIndex, 0, node);
  else nodes.push(node);
  return updateDialogue(doc, dialogueId, { nodes });
}

export function removeNode(doc: ClassicDocument, dialogueId: string, nodeId: string): ClassicDocument {
  const dialogue = doc.dialogues[dialogueId];
  if (!dialogue) return doc;
  const node = dialogue.nodes.find((item) => item.id === nodeId);
  if (!node || node.type === "end" || dialogue.nodes.length <= 1) return doc;
  const fallback = outgoingTargets(node)[0] ?? dialogue.nodes.find((item) => item.type === "end")?.id ?? "";
  const nodes = dialogue.nodes.filter((item) => item.id !== nodeId)
    .map((item) => retarget(item, nodeId, fallback));
  const startNodeId = dialogue.startNodeId === nodeId ? nodes[0]?.id ?? "n1" : dialogue.startNodeId;
  return updateDialogue(doc, dialogueId, { nodes, startNodeId });
}

export function patchNode(doc: ClassicDocument, dialogueId: string, nodeId: string, patch: Record<string, unknown>): ClassicDocument {
  const dialogue = doc.dialogues[dialogueId];
  if (!dialogue) return doc;
  const nodes = dialogue.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } as ClassicDialogueNode : node);
  return updateDialogue(doc, dialogueId, { nodes });
}

/** Renames a node and rewires every incoming edge plus the start pointer. */
export function renameNode(doc: ClassicDocument, dialogueId: string, nodeId: string, nextId: string): ClassicDocument {
  const dialogue = doc.dialogues[dialogueId];
  if (!dialogue || nodeId === nextId || !dialogue.nodes.some((node) => node.id === nodeId)
    || dialogue.nodes.some((node) => node.id === nextId)) return doc;
  const nodes = dialogue.nodes.map((node) => retarget(node, nodeId, nextId))
    .map((node) => node.id === nodeId ? { ...node, id: nextId } : node);
  return updateDialogue(doc, dialogueId, {
    nodes, startNodeId: dialogue.startNodeId === nodeId ? nextId : dialogue.startNodeId,
  });
}
