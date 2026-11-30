import type { LicenseEntry } from "../course-format.ts";
import { HttpError } from "../http-error.ts";
import {
  classicCourseSchema, classicDialogueSchema, classicLevelSchema,
  type ClassicCourseJson, type ClassicCoursePack, type ClassicDialogueJson, type ClassicLevelJson,
} from "./format.ts";
import { validateClassicDialogue } from "./validate-dialogue.ts";
import { validateClassicLevels } from "./validate-levels.ts";
import { validateClassicReuse, type ClassicJudgeEntry } from "./validate-reuse.ts";
import {
  classicIssue, classicZodIssues, parseClassicJson, type ClassicValidationIssue,
} from "./validation-helpers.ts";

const ALLOWED_PATH = /^(?:classic\/(?:course\.json|levels\/[^/]+\.json|dialogues\/[^/]+\.json)|challenges\/[^/]+\.json|judges\/[^/]+\.json|licenses\/[^/]+\.json|sealed\/judges\/[^/]+\.json|media\/.+|sounds\/.+|artifact\.json)$/;
const encoder = new TextEncoder();

export interface ValidatedClassicPack extends ClassicCoursePack {
  licenses: LicenseEntry[];
  judgeById: Map<string, ClassicJudgeEntry>;
  mediaPaths: Record<string, string[]>;
  hiddenCaseCount: number;
  nodeCount: number;
}

export interface ClassicValidationResult {
  ok: boolean;
  issues: ClassicValidationIssue[];
  pack?: ValidatedClassicPack;
  stats: { files: number; levels: number; dialogues: number; nodes: number; challenges: number; hiddenCases: number };
}

export function validateClassicPack(files: Record<string, string>): ClassicValidationResult {
  const issues: ClassicValidationIssue[] = [];
  const paths = Object.keys(files);
  for (const path of paths) {
    if (!/^[a-z0-9][a-z0-9._/-]*$/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) {
      issues.push(classicIssue("INVALID_PACK_PATH", path, "非法课程包路径", "$"));
    } else if (!ALLOWED_PATH.test(path)) {
      issues.push(classicIssue("INVALID_PACK_PATH", path, "路径不在 classic 课程包白名单内", "$"));
    }
    if (path === "course.json" || path === "start.txt") {
      issues.push(classicIssue("LEGACY_FORMAT_REMOVED", path, "WebGAL 遗留格式已废除；classic 入口是 classic/course.json", "$"));
    }
    if (/^(?:maps|tilesets|events|database)\//.test(path)) {
      issues.push(classicIssue("MIXED_COURSE_KIND", path, "classic 包不得包含 RPGJS 地图、事件或数据库目录", "$"));
    }
    if (encoder.encode(files[path] ?? "").byteLength > 2 * 1024 * 1024) {
      issues.push(classicIssue("PAYLOAD_TOO_LARGE", path, "单个文本文件超过 2 MiB", "$"));
    }
  }
  if (paths.length > 200) issues.push(classicIssue("BUDGET_EXCEEDED", "classic/course.json", "课程包最多 200 个文件", "$"));
  if (paths.reduce((sum, path) => sum + encoder.encode(files[path] ?? "").byteLength, 0) > 24 * 1024 * 1024) {
    issues.push(classicIssue("PAYLOAD_TOO_LARGE", "classic/course.json", "课程包文本总体积超过 24 MiB", "$"));
  }
  const hasClassic = files["classic/course.json"] !== undefined;
  const hasRpgjs = files["project.json"] !== undefined;
  if (hasClassic && hasRpgjs) issues.push(classicIssue("MIXED_COURSE_KIND", "classic/course.json", "classic 与 RPGJS 入口不能同时存在", "$"));
  if (!hasClassic) {
    issues.push(classicIssue("INVALID_PACK", "classic/course.json", "缺少 classic/course.json", "$"));
    return { ok: false, issues, stats: emptyStats(paths.length) };
  }
  const rawCourse = parseClassicJson(files, "classic/course.json", issues);
  const parsedCourse = classicCourseSchema.safeParse(rawCourse);
  if (!parsedCourse.success) {
    issues.push(...classicZodIssues(parsedCourse.error, "classic/course.json"));
    return { ok: false, issues, stats: emptyStats(paths.length) };
  }
  const course = parsedCourse.data;
  const reuse = validateClassicReuse(files, issues);
  const levels: ClassicLevelJson[] = [];
  const levelById = new Map<string, ClassicLevelJson>();
  for (const path of paths.filter((item) => /^classic\/levels\/[^/]+\.json$/.test(item))) {
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const parsed = classicLevelSchema.safeParse(value);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path)); continue; }
    const level = parsed.data;
    if (path !== `classic/levels/${level.id}.json`) issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", path, "关卡文件名必须等于关卡 id", "$.id"));
    if (levelById.has(level.id)) issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", path, `关卡 id 重复: ${level.id}`, "$.id"));
    levelById.set(level.id, level);
    levels.push(level);
  }
  const dialogues: ClassicDialogueJson[] = [];
  const dialogueById = new Map<string, ClassicDialogueJson>();
  for (const path of paths.filter((item) => /^classic\/dialogues\/[^/]+\.json$/.test(item))) {
    const value = parseClassicJson(files, path, issues);
    if (value === null) continue;
    const parsed = classicDialogueSchema.safeParse(value);
    if (!parsed.success) { issues.push(...classicZodIssues(parsed.error, path)); continue; }
    const dialogue = parsed.data;
    if (path !== `classic/dialogues/${dialogue.id}.json`) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, "对话文件名必须等于对话 id", "$.id"));
    if (dialogueById.has(dialogue.id)) issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", path, `对话 id 重复: ${dialogue.id}`, "$.id"));
    dialogueById.set(dialogue.id, dialogue);
    dialogues.push(dialogue);
  }
  validateOrderAndChapters(course, levelById, issues);
  validateClassicLevels(course, levels, new Set(dialogueById.keys()), reuse, issues);
  const speakerIds = new Set<string>();
  for (const speaker of course.speakers) {
    if (speakerIds.has(speaker.id)) {
      issues.push(classicIssue("CLASSIC_DIALOGUE_GRAPH_INVALID", "classic/course.json", `说话人 id 重复: ${speaker.id}`, "$.speakers"));
    }
    speakerIds.add(speaker.id);
  }
  for (const speaker of course.speakers) {
    if (speaker.portraitMediaId && !reuse.mediaIds.has(speaker.portraitMediaId)) {
      issues.push(classicIssue("E_MEDIA_NOT_FOUND", "classic/course.json", `说话人头像媒体不存在: ${speaker.portraitMediaId}`, "$.speakers"));
    }
  }
  const mediaRefs = new Set<string>();
  for (const dialogue of dialogues) {
    validateClassicDialogue(dialogue, `classic/dialogues/${dialogue.id}.json`, course.variables, new Set(course.levelOrder), speakerIds, mediaRefs, issues);
  }
  for (const mediaId of mediaRefs) {
    if (!reuse.mediaIds.has(mediaId)) issues.push(classicIssue("E_MEDIA_NOT_FOUND", "classic/dialogues", `对话媒体不存在: ${mediaId}`, "$.mediaId"));
  }
  const hiddenCaseCount = [...reuse.judgeById.values()].filter((entry) => entry.sealed).reduce((sum, entry) => sum + entry.judge.cases.length, 0);
  const nodeCount = dialogues.reduce((sum, dialogue) => sum + dialogue.nodes.length, 0);
  const stats = { files: paths.length, levels: levels.length, dialogues: dialogues.length, nodes: nodeCount, challenges: reuse.challenges.length, hiddenCases: hiddenCaseCount };
  if (issues.length) return { ok: false, issues, stats };
  return {
    ok: true, issues, stats,
    pack: {
      course, levels: Object.fromEntries(levelById), dialogues: Object.fromEntries(dialogueById),
      challenges: reuse.challenges, judges: reuse.judges, licenses: reuse.licenses,
      judgeById: reuse.judgeById,
      mediaPaths: Object.fromEntries([...reuse.mediaPaths].map(([id, paths]) => [id, [...paths]])),
      hiddenCaseCount, nodeCount,
    },
  };
}

function validateOrderAndChapters(
  course: ClassicCourseJson, levels: Map<string, ClassicLevelJson>, issues: ClassicValidationIssue[],
): void {
  const chapterIds = new Set<string>();
  for (const chapter of course.chapters) {
    if (chapterIds.has(chapter.id)) issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", "classic/course.json", `章节 id 重复: ${chapter.id}`, "$.chapters"));
    chapterIds.add(chapter.id);
  }
  for (const id of course.levelOrder) {
    if (!levels.has(id)) issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", "classic/course.json", `levelOrder 指向缺失关卡: ${id}`, "$.levelOrder"));
  }
  for (const id of levels.keys()) {
    if (!course.levelOrder.includes(id)) issues.push(classicIssue("CLASSIC_LEVEL_ORDER_INVALID", `classic/levels/${id}.json`, "关卡未列入 levelOrder", "$.id"));
  }
}

function emptyStats(files: number): ClassicValidationResult["stats"] {
  return { files, levels: 0, dialogues: 0, nodes: 0, challenges: 0, hiddenCases: 0 };
}

export function assertValidClassicPack(files: Record<string, string>): ValidatedClassicPack {
  const result = validateClassicPack(files);
  if (!result.ok || !result.pack) {
    const first = result.issues[0]!;
    throw new HttpError(422, first.code, `${first.path}${first.jsonPath ? ` ${first.jsonPath}` : ""}: ${first.message}`);
  }
  return result.pack;
}
