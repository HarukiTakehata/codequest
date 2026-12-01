import { classicCourseSchema, classicDialogueSchema, classicLevelSchema, type ClassicLevelJson } from "../../../src/lib/classic/format";
import { challengeSchema, judgeSchema, type ChallengeJson, type JudgeJson } from "../../../src/lib/course-format";
import type {
  ClassicDialogue, ClassicLevelDetail, ClassicLevelSummary, ClassicOutline, CourseInfo,
} from "./api";

const IMAGE_EXTS = new Set([".png", ".webp", ".jpg", ".jpeg", ".svg", ".gif"]);
const AUDIO_EXTS = new Set([".mp3", ".ogg", ".wav", ".webm", ".m4a"]);

export interface ClassicPreviewMediaUrls {
  images: Record<string, string[]>;
  audio: Record<string, string[]>;
}

export interface ClassicPreviewData {
  course: CourseInfo;
  outline: ClassicOutline;
  levels: Record<string, ClassicLevelDetail>;
  dialogues: Record<string, ClassicDialogue>;
  mediaUrls: ClassicPreviewMediaUrls;
}

export interface ClassicPreviewParseResult {
  data?: ClassicPreviewData;
  error?: string;
  /** An empty course draft is a valid authoring state, not a broken pack. */
  empty?: boolean;
}

function readJson(files: Record<string, string>, path: string): unknown {
  const text = files[path];
  if (text === undefined) return undefined;
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

function isEmptyCourse(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const levelOrder = (value as { levelOrder?: unknown }).levelOrder;
  return Array.isArray(levelOrder) && levelOrder.length === 0;
}

function mediaIdFromPackagePath(path: string): string {
  return path.replace(/^(?:media|sounds)\//, "").replace(/\.[^.]+$/, "");
}

function readMediaUrls(files: Record<string, string>): ClassicPreviewMediaUrls {
  const images: Record<string, string[]> = {};
  const audio: Record<string, string[]> = {};
  for (const [path, content] of Object.entries(files)) {
    if (!/^(?:media|sounds)\//.test(path)) continue;
    // Draft media is stored as a data URL; blob URLs stay usable only in the
    // originating editor window, so do not forward them to the iframe.
    if (!content.startsWith("data:")) continue;
    const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
    const bucket = IMAGE_EXTS.has(extension) ? images : AUDIO_EXTS.has(extension) ? audio : null;
    if (!bucket) continue;
    const id = mediaIdFromPackagePath(path);
    (bucket[id] ??= []).push(content);
  }
  return { images, audio };
}

function readJudge(files: Record<string, string>, path: string): JudgeJson | null {
  const value = readJson(files, path);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = { ...(value as Record<string, unknown>) };
  delete raw.sealed;
  const parsed = judgeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function zodIssuePath(path: PropertyKey[]): string {
  return path.length
    ? `$${path.map((part) => typeof part === "number" ? `[${part}]` : `.${String(part)}`).join("")}`
    : "$";
}

export function parseClassicPreviewPack(files: Record<string, string>): ClassicPreviewParseResult {
  const courseValue = readJson(files, "classic/course.json");
  if (isEmptyCourse(courseValue)) return { empty: true };
  const courseParsed = classicCourseSchema.safeParse(courseValue);
  if (!courseParsed.success) {
    const issue = courseParsed.error.issues[0];
    const detail = issue ? `：${zodIssuePath(issue.path)} ${issue.message}` : "";
    return { error: `classic/course.json 不合法，无法预览${detail}。` };
  }
  const course = courseParsed.data;

  const levels = new Map<string, ClassicLevelJson>();
  for (const [path, text] of Object.entries(files)) {
    if (!/^classic\/levels\/[^/]+\.json$/.test(path)) continue;
    let value: unknown;
    try { value = JSON.parse(text) as unknown; } catch { continue; }
    const parsed = classicLevelSchema.safeParse(value);
    if (parsed.success) levels.set(parsed.data.id, parsed.data);
  }

  const dialogues: Record<string, ClassicDialogue> = {};
  for (const [path, text] of Object.entries(files)) {
    if (!/^classic\/dialogues\/[^/]+\.json$/.test(path)) continue;
    let value: unknown;
    try { value = JSON.parse(text) as unknown; } catch { continue; }
    const parsed = classicDialogueSchema.safeParse(value);
    if (parsed.success) dialogues[parsed.data.id] = parsed.data as unknown as ClassicDialogue;
  }

  const challenges = new Map<string, ChallengeJson>();
  for (const [path] of Object.entries(files)) {
    if (!/^challenges\/[^/]+\.json$/.test(path)) continue;
    const parsed = challengeSchema.safeParse(readJson(files, path));
    if (parsed.success) challenges.set(parsed.data.id, parsed.data);
  }

  const judges = new Map<string, JudgeJson>();
  for (const [path] of Object.entries(files)) {
    if (!/^(?:judges|sealed\/judges)\/[^/]+\.json$/.test(path)) continue;
    const judge = readJudge(files, path);
    if (judge) judges.set(judge.id, judge);
  }

  const levelOrder = course.levelOrder.filter((id) => levels.has(id));
  const summaries: ClassicLevelSummary[] = levelOrder.map((levelId, index) => {
    const level = levels.get(levelId)!;
    const challenge = challenges.get(level.challenge.challengeId);
    return {
      id: level.id,
      chapterId: level.chapterId,
      order: index + 1,
      title: level.title,
      summary: level.summary,
      objective: level.objective,
      estimatedMinutes: level.estimatedMinutes,
      lang: challenge?.lang ?? course.langs[0] ?? "javascript",
      rewardPoints: level.rewards.points ?? 0,
      // Preview never locks levels: authors must be able to inspect any level.
      status: "in_progress",
      attemptCount: 0,
      introDialogueId: level.dialogue.introDialogueId,
      outroDialogueId: level.dialogue.outroDialogueId,
    };
  });
  const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));

  const chapters = course.chapters.map((chapter) => {
    const chapterLevels = summaries.filter((summary) => summary.chapterId === chapter.id);
    return {
      ...chapter,
      levelIds: chapterLevels.map((level) => level.id),
      completed: 0,
      total: chapterLevels.length,
    };
  });

  const courseInfo: CourseInfo & { kind: "classic" } = {
    id: course.id,
    slug: course.slug,
    title: course.title,
    summary: course.summary,
    langs: course.langs,
    difficulty: course.difficulty,
    version: 0,
    kind: "classic",
  };
  const outline: ClassicOutline = {
    course: courseInfo,
    chapters,
    levels: summaries,
    progress: {
      revision: 0,
      currentLevelId: summaries[0]?.id,
      completed: 0,
      total: summaries.length,
      points: 0,
      variables: course.variables,
    },
  };

  const details: Record<string, ClassicLevelDetail> = {};
  for (const levelId of levelOrder) {
    const level = levels.get(levelId)!;
    const summary = summaryById.get(levelId)!;
    const challenge = challenges.get(level.challenge.challengeId);
    const publicJudgeId = level.challenge.publicJudgeId ?? challenge?.judge;
    const publicJudge = publicJudgeId ? judges.get(publicJudgeId) : undefined;
    const publicCases = publicJudge?.kind === "oi"
      ? publicJudge.cases.map((test) => ({
        id: test.id, name: test.name, stdin: test.stdin, expected: test.expected,
        mode: test.mode ?? "eol", weight: test.weight,
      }))
      : [];
    const intro = level.dialogue.introDialogueId ? dialogues[level.dialogue.introDialogueId] : undefined;
    const outro = level.dialogue.outroDialogueId ? dialogues[level.dialogue.outroDialogueId] : undefined;
    details[levelId] = {
      courseVersion: course.version,
      revision: 0,
      level: {
        ...summary,
        chapterId: level.chapterId,
      },
      challenge: {
        id: challenge?.id ?? level.challenge.challengeId,
        title: challenge?.title ?? level.title,
        description: challenge?.description ?? "",
        lang: challenge?.lang ?? course.langs[0] ?? "javascript",
        mode: challenge?.mode ?? "code",
        template: challenge?.template ?? "",
        templates: challenge?.templates,
        goals: challenge?.goals ?? [],
        requireAllGoals: challenge?.requireAllGoals ?? false,
        presetFiles: challenge?.presetFiles ?? {},
        termMode: challenge?.termMode,
        hint: challenge?.hint,
      },
      publicJudge: {
        id: publicJudge?.id ?? publicJudgeId ?? "",
        cases: publicCases,
      },
      dialogues: { intro, outro },
      speakers: course.speakers,
      variables: course.variables,
    };
  }

  return {
    data: {
      course: courseInfo,
      outline,
      levels: details,
      dialogues,
      mediaUrls: readMediaUrls(files),
    },
  };
}
