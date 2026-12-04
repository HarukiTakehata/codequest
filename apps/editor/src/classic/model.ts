/** Pure model for classic (non-RPGJS) courses. No DOM/React APIs. */
import {
  classicChallengeSchema,
  type ClassicChallengeJson, type ClassicChallengeRef, type ClassicCondition, type ClassicCourseJson, type ClassicDialogueJson,
  type ClassicDialogueNode, type ClassicLang, type ClassicLevelJson, type ClassicPrimitive,
  type ClassicSpeaker, type ClassicTestCaseJson, type ClassicVariableWrite,
} from "../../../../src/lib/classic/format";
import { CLASSIC_LANG_ORDER, initialClassicCode } from "../../../../src/lib/classic/languages";
import { defaultTemplateForLanguage } from "./language-templates";

export type ClassicTab = "course" | "levels" | "dialogues" | "issues";

export interface ClassicDocument {
  course: ClassicCourseJson;
  levels: Record<string, ClassicLevelJson>;
  dialogues: Record<string, ClassicDialogueJson>;
  /** Reused classic pack files: challenges/, licenses/, media/, sounds/. */
  files: Record<string, string>;
}

export interface ClassicUi {
  tab: ClassicTab;
  levelId: string | null;
  dialogueId: string | null;
  nodeId: string | null;
  /** Explicit event-flow preview selection; falls back to the level intro when absent. */
  previewDialogueId?: string | null;
  /** Optional node override for "jump to and play from this node". */
  previewDialogueNodeId?: string | null;
  previewDialogueRun?: number;
}

export type ClassicSaveState = "unsaved" | "saving" | "saved" | "failed";

export interface ClassicIssue {
  code: string;
  severity: "error" | "warning" | "info";
  path: string;
  jsonPath?: string;
  message: string;
  hint?: string;
  docUrl?: string;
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

export function defaultTestCases(): ClassicTestCaseJson[] {
  return [{ id: "t1", name: "样例", stdin: "", expected: "hello\n", mode: "eol", visibility: "public" }];
}

function starterChallenge(id: string): string {
  return JSON.stringify({
    id, title: "第一行输出", description: "让 stdout 恰好输出一行 hello。",
    lang: "javascript", mode: "code",
    template: "// TODO: 用 console.log 输出 hello\nconsole.log(\"TODO\");\n",
    goals: [], requireAllGoals: false, testCases: defaultTestCases(),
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

function starterLevel(challengeId: string): ClassicLevelJson {
  return {
    schemaVersion: 1, id: STARTER_LEVEL_ID, chapterId: "ch_main",
    title: "第一关：输出 hello", summary: "让程序说出 hello。",
    objective: "使用 console.log 让 stdout 恰好输出一行 hello。",
    estimatedMinutes: 5,
    challenge: { challengeId },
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
  const challengeId = "ch_first";
  const level = starterLevel(challengeId);
  const dialogue = starterDialogue();
  const id = options.id?.trim() || "classic-course";
  const course: ClassicCourseJson = {
    schemaVersion: 1, courseKind: "classic", id, slug: options.slug?.trim() || id,
    title: options.title?.trim() || "经典按关课程", summary: "从第一行代码开始的按关挑战。",
    langs: ["javascript"], difficulty: "beginner", version: "1.0.0", c2wMode: false,
    speakers: [{ id: "mentor", name: "导师" }],
    chapters: [{ id: "ch_main", title: "第一章节" }], levelOrder: [level.id], variables: {},
    createdAt: time, updatedAt: time,
  };
  return {
    course, levels: { [level.id]: level }, dialogues: { [dialogue.id]: dialogue },
    files: {
      [`challenges/${challengeId}.json`]: starterChallenge(challengeId),
    },
  };
}

function touch(doc: ClassicDocument, patch: Partial<ClassicCourseJson>): ClassicDocument {
  return { ...doc, course: { ...doc.course, ...patch, updatedAt: nowIso() } };
}

export function updateCourse(doc: ClassicDocument, patch: Partial<ClassicCourseJson>): ClassicDocument {
  return touch(doc, patch);
}

/**
 * Updates course languages and keeps every challenge editable in each one.
 * Missing templates are seeded with that language's starter code; removing a
 * language drops its template so the learner switch cannot expose stale code.
 */
export function setCourseLanguages(doc: ClassicDocument, langs: ClassicLang[]): ClassicDocument {
  const ordered = CLASSIC_LANG_ORDER.filter((lang) => langs.includes(lang));
  if (!ordered.length) return doc;
  const files = { ...doc.files };
  for (const [path, raw] of Object.entries(files)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    let challenge: ClassicChallengeJson;
    try {
      const parsed = classicChallengeSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) continue;
      challenge = parsed.data;
    } catch { continue; }
    const templates: Partial<Record<ClassicLang, string>> = { ...challenge.templates };
    for (const lang of ordered) {
      if (templates[lang] === undefined) templates[lang] = initialClassicCode(challenge, lang);
    }
    for (const lang of Object.keys(templates) as ClassicLang[]) {
      if (!ordered.includes(lang)) delete templates[lang];
    }
    const nextLang = ordered.includes(challenge.lang) ? challenge.lang : ordered[0]!;
    files[path] = JSON.stringify({ ...challenge, lang: nextLang, template: templates[nextLang]!, templates }, null, 2);
  }
  return updateCourse({ ...doc, files }, { langs: ordered });
}

const DEFAULT_C2W_COMMAND = ["sh", "-c", "sh /workspace/answer.sh"];

/** Enabling c2wMode seeds a runnable command for every level-owned challenge. */
export function setC2wMode(doc: ClassicDocument, enabled: boolean): ClassicDocument {
  let next = updateCourse(doc, { c2wMode: enabled });
  if (!enabled) return next;
  const files = { ...next.files };
  for (const level of Object.values(next.levels)) {
    if (!level.challenge) continue;
    const path = `challenges/${level.challenge.challengeId}.json`;
    const raw = files[path];
    if (!raw) continue;
    try {
      const challenge = JSON.parse(raw) as ClassicChallengeJson;
      if (challenge.c2w) continue;
      files[path] = JSON.stringify({ ...challenge, c2w: { command: DEFAULT_C2W_COMMAND } }, null, 2);
    } catch { /* invalid challenges surface in the issue panel */ }
  }
  next = { ...next, files };
  return next;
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

export function referencedIds(doc: ClassicDocument): { challenges: string[] } {
  const challenges: string[] = [];
  for (const [path, text] of Object.entries(doc.files)) {
    try {
      const value = JSON.parse(text) as { id?: unknown };
      if (typeof value.id !== "string") continue;
      if (path.startsWith("challenges/")) challenges.push(value.id);
    } catch { /* invalid files surface in the issue panel */ }
  }
  return { challenges };
}

/** Challenge IDs are stable per level; the teacher never picks from a global list. */
function boundChallengeId(prefix: string, base: string, used: Set<string>): string {
  const clean = base.replace(/[^a-z0-9_-]/gi, "").toLowerCase() || "level";
  const maxLength = 64 - prefix.length;
  let candidate = `${prefix}${clean.slice(0, Math.max(1, maxLength))}`;
  for (let index = 2; used.has(candidate); index += 1) {
    const suffix = `_${index}`;
    candidate = `${prefix}${clean.slice(0, Math.max(1, maxLength - suffix.length))}${suffix}`;
  }
  return candidate;
}

function boundChallengeIdForLevel(doc: ClassicDocument, levelId: string): string {
  const { challenges } = referencedIds(doc);
  const used = new Set([
    ...challenges,
    ...Object.values(doc.levels).flatMap((level) => level.challenge ? [level.challenge.challengeId] : []),
  ]);
  return boundChallengeId("ch_", levelId, used);
}

function boundChallengeFile(level: ClassicLevelJson, challengeId: string, lang: ClassicLang): string {
  return JSON.stringify({
    id: challengeId, title: level.title || challengeId, description: level.objective,
    lang, mode: lang === "shell" ? "term" : "code",
    ...(lang === "shell" ? { termMode: "script" } : {}),
    template: defaultTemplateForLanguage(lang),
    goals: [], requireAllGoals: false, testCases: defaultTestCases(),
  }, null, 2);
}

/** Enables or disables the level-owned challenge; disabling keeps its files so re-enabling restores the authored content. */
export function setLevelChallenge(doc: ClassicDocument, levelId: string, enabled: boolean): ClassicDocument {
  const level = doc.levels[levelId];
  if (!level) return doc;
  if (!enabled) {
    if (!level.challenge) return doc;
    return updateLevel(doc, levelId, { challenge: undefined });
  }
  if (level.challenge) return doc;
  const reusable = reusableBoundChallenge(doc, levelId);
  if (reusable) return updateLevel(doc, levelId, { challenge: reusable });
  const challengeId = boundChallengeIdForLevel(doc, levelId);
  const lang = doc.course.langs[0] ?? "javascript";
  const files = {
    ...doc.files,
    [`challenges/${challengeId}.json`]: boundChallengeFile(level, challengeId, lang),
  };
  return updateLevel({ ...doc, files }, levelId, { challenge: { challengeId } });
}

/** Reuses a challenge file left behind by disabling this level, never another level's live challenge. */
function reusableBoundChallenge(doc: ClassicDocument, levelId: string): ClassicChallengeRef | null {
  const id = boundChallengeId("ch_", levelId, new Set());
  if (Object.values(doc.levels).some((level) => level.challenge?.challengeId === id)) return null;
  const raw = doc.files[`challenges/${id}.json`];
  if (raw === undefined) return null;
  try {
    const parsed = classicChallengeSchema.safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.id === id ? { challengeId: id } : null;
  } catch { return null; }
}

function removeChallengeFiles(
  doc: ClassicDocument,
  challengeId: string,
  remaining: Record<string, ClassicLevelJson>,
): ClassicDocument {
  if (Object.values(remaining).some((item) => item.challenge?.challengeId === challengeId)) return doc;
  const challengePath = `challenges/${challengeId}.json`;
  if (doc.files[challengePath] === undefined) return doc;
  const files = { ...doc.files };
  delete files[challengePath];
  return { ...doc, files };
}

export function addLevel(doc: ClassicDocument): ClassicDocument {
  const id = nextId("l", doc.course.levelOrder);
  const level: ClassicLevelJson = {
    schemaVersion: 1, id, chapterId: doc.course.chapters[0]?.id ?? "ch_main",
    title: `新关卡 ${id}`, objective: "完成挑战并通过判题。",
    dialogue: {}, unlock: { kind: "sequential" }, rewards: { points: 10 },
  };
  const updated = touch(doc, { levelOrder: [...doc.course.levelOrder, id] });
  const withLevel = { ...updated, levels: { ...updated.levels, [id]: level } };
  return setLevelChallenge(withLevel, id, true);
}

export function removeLevel(doc: ClassicDocument, id: string): ClassicDocument {
  const level = doc.levels[id];
  const levels = { ...doc.levels };
  delete levels[id];
  const challengeId = level?.challenge?.challengeId ?? boundChallengeId("ch_", id, new Set());
  const cleaned = level ? removeChallengeFiles(doc, challengeId, levels) : doc;
  return touch({ ...cleaned, levels }, { levelOrder: doc.course.levelOrder.filter((item) => item !== id) });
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
